-- Going Rate · PostgreSQL 16 + PostGIS 3 schema
-- One normalized model for every source. Adapters write raw payloads to source_record,
-- the normalizer turns them into listing rows, the scoring job writes listing_score.
-- Coordinates are WGS84 (EPSG:4326); spatial joins against Flemish layers (Lambert 72/2008)
-- are done with ST_Transform at query time or in materialized views.

CREATE EXTENSION IF NOT EXISTS postgis;

-- ---------------------------------------------------------------- reference geography
CREATE TABLE province (
  nis_code     text PRIMARY KEY,                 -- e.g. '10000' Antwerpen
  name_nl      text NOT NULL,
  geom         geometry(MultiPolygon, 4326)
);

CREATE TABLE municipality (
  nis_code       text PRIMARY KEY,               -- Statbel REFNIS code, e.g. '11002'
  name_nl        text NOT NULL,
  province_nis   text NOT NULL REFERENCES province(nis_code),
  valid_from     date NOT NULL DEFAULT '2025-01-01',   -- municipal mergers change codes
  replaced_by    text REFERENCES municipality(nis_code),
  centroid       geometry(Point, 4326) NOT NULL,
  geom           geometry(MultiPolygon, 4326)
);
CREATE INDEX municipality_geom_gix ON municipality USING gist (geom);

-- Precomputed neighbours used by the thin-data fallback.
CREATE TABLE municipality_neighbour (
  nis_code      text REFERENCES municipality(nis_code),
  neighbour_nis text REFERENCES municipality(nis_code),
  distance_km   numeric(6,2) NOT NULL,
  PRIMARY KEY (nis_code, neighbour_nis)
);

-- ---------------------------------------------------------------- sold-price statistics
CREATE TYPE property_type AS ENUM ('house', 'apartment', 'land');

-- One row per Statbel publication cell: municipality x type x quarter.
CREATE TABLE price_stat (
  nis_code         text NOT NULL REFERENCES municipality(nis_code),
  property_type    property_type NOT NULL,
  period           text NOT NULL,                -- '2026Q2'
  period_end       date NOT NULL,
  n_transactions   integer NOT NULL CHECK (n_transactions >= 0),
  median_price     numeric(12,2),                -- EUR, NULL when suppressed
  median_price_m2  numeric(10,2),                -- EUR/m2 (land: per m2 of plot)
  source           text NOT NULL,                -- 'statbel' | 'sample'
  source_version   text NOT NULL,                -- file name / publication date
  ingested_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (nis_code, property_type, period, source)
);

-- Output of the baseline job: trend-adjusted baseline per municipality and type.
CREATE TABLE baseline (
  nis_code          text NOT NULL REFERENCES municipality(nis_code),
  property_type     property_type NOT NULL,
  as_of             date NOT NULL,
  price_m2          numeric(10,2) NOT NULL,       -- rolled forward to as_of
  raw_price_m2      numeric(10,2) NOT NULL,       -- before the trend
  quarterly_trend   numeric(6,4) NOT NULL,        -- e.g. 0.0080 = +0.8 % per quarter
  n_local           integer NOT NULL,
  n_effective       numeric(8,1) NOT NULL,
  fallback          text NOT NULL,                -- 'none' | 'neighbours' | 'province'
  confidence        text NOT NULL CHECK (confidence IN ('high','medium','low')),
  PRIMARY KEY (nis_code, property_type, as_of)
);

-- Coefficients of the hedonic model, versioned so every score is reproducible.
CREATE TABLE model_version (
  id            serial PRIMARY KEY,
  created_at    timestamptz NOT NULL DEFAULT now(),
  coefficients  jsonb NOT NULL,                  -- size elasticity, EPC, age bands, plot
  ask_margin    jsonb NOT NULL,                  -- asking-vs-sold calibration per type
  notes         text
);

-- ---------------------------------------------------------------- sources and listings
CREATE TABLE source (
  id            text PRIMARY KEY,                -- 'sample', 'biddit', 'immoweb', ...
  name          text NOT NULL,
  kind          text NOT NULL,                   -- 'portal' | 'auction' | 'government' | 'register'
  licence       text,                            -- licence or agreement under which we ingest
  access_status text NOT NULL DEFAULT 'blocked'  -- 'open' | 'licensed' | 'sample' | 'blocked'
                CHECK (access_status IN ('open','licensed','sample','blocked')),
  robots_checked_at timestamptz
);

-- Raw payload as received; lets us re-normalize without re-fetching.
CREATE TABLE source_record (
  source_id     text NOT NULL REFERENCES source(id),
  external_id   text NOT NULL,
  fetched_at    timestamptz NOT NULL DEFAULT now(),
  payload       jsonb NOT NULL,
  PRIMARY KEY (source_id, external_id, fetched_at)
);

CREATE TYPE sale_type AS ENUM ('private', 'auction', 'public_sale', 'forced_sale');

CREATE TABLE listing (
  id              bigserial PRIMARY KEY,
  source_id       text NOT NULL REFERENCES source(id),
  external_id     text NOT NULL,
  source_url      text NOT NULL,
  title           text NOT NULL,
  property_type   property_type NOT NULL,
  asking_price    numeric(12,2) NOT NULL CHECK (asking_price > 0),
  currency        char(3) NOT NULL DEFAULT 'EUR',
  living_area_m2  numeric(8,1),                   -- NULL for land
  plot_area_m2    numeric(10,1),
  build_year      smallint,
  epc_label       char(1) CHECK (epc_label IN ('A','B','C','D','E','F')),
  epc_kwh_m2      integer,
  nis_code        text NOT NULL REFERENCES municipality(nis_code),
  address         text,
  location        geometry(Point, 4326) NOT NULL,
  location_precision text NOT NULL DEFAULT 'address',  -- 'address' | 'street' | 'municipality'
  zoning          text,                           -- from Geopunt: 'residential', 'agricultural', ...
  flood_p_score   char(1),                        -- watertoets parcel score A-D
  flood_g_score   char(1),                        -- watertoets building score A-D
  sale_type       sale_type NOT NULL DEFAULT 'private',
  auction_phase   text,                           -- 'announced' | 'bidding' | 'closed'
  deadline        timestamptz,                    -- end of bidding / offer deadline
  ownership       text NOT NULL DEFAULT 'full',   -- 'full' | 'bare' (naakte eigendom) | 'leasehold'
  on_vacancy_register boolean NOT NULL DEFAULT false,
  description     text,
  first_seen      timestamptz NOT NULL DEFAULT now(),
  last_seen       timestamptz NOT NULL DEFAULT now(),
  is_active       boolean NOT NULL DEFAULT true,
  UNIQUE (source_id, external_id)
);
CREATE INDEX listing_location_gix ON listing USING gist (location);
CREATE INDEX listing_filter_idx   ON listing (property_type, asking_price) WHERE is_active;

-- Price history, so price drops become a signal and scores are reproducible.
CREATE TABLE listing_price (
  listing_id   bigint REFERENCES listing(id) ON DELETE CASCADE,
  observed_at  timestamptz NOT NULL DEFAULT now(),
  asking_price numeric(12,2) NOT NULL,
  PRIMARY KEY (listing_id, observed_at)
);

CREATE TABLE listing_score (
  listing_id        bigint PRIMARY KEY REFERENCES listing(id) ON DELETE CASCADE,
  model_version_id  integer NOT NULL REFERENCES model_version(id),
  scored_at         timestamptz NOT NULL DEFAULT now(),
  expected_price    numeric(12,2),
  score             numeric(6,4),                 -- (expected - asking) / expected
  band              text NOT NULL,                -- 'under' | 'fair' | 'over' | 'not_comparable'
  confidence        text NOT NULL,
  risk_level        text NOT NULL,                -- 'low' | 'medium' | 'high'
  flags             jsonb NOT NULL,               -- [{code, level, title, detail}]
  total_cost        jsonb NOT NULL,               -- duties, notary, both scenarios
  explanation       jsonb NOT NULL                -- every factor, for the side panel
);

-- ---------------------------------------------------------------- phase 2: users
CREATE TABLE app_user (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text UNIQUE NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE saved_search (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  name        text NOT NULL,
  filters     jsonb NOT NULL,                     -- same shape as the API query
  area        geometry(Polygon, 4326),            -- optional drawn area
  alert_email boolean NOT NULL DEFAULT false,
  last_alerted_at timestamptz
);

CREATE TABLE watchlist_item (
  user_id     uuid REFERENCES app_user(id) ON DELETE CASCADE,
  listing_id  bigint REFERENCES listing(id) ON DELETE CASCADE,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, listing_id)
);
