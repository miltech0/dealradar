// DealRadar — SQLite semasi (tek kaynak)

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (marketplace TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, image_url TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, category TEXT, PRIMARY KEY (marketplace, external_id));
CREATE TABLE IF NOT EXISTS price_observations (id INTEGER PRIMARY KEY AUTOINCREMENT, marketplace TEXT NOT NULL, external_id TEXT NOT NULL, price_cents INTEGER NOT NULL, observed_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_observation_lookup ON price_observations(marketplace, external_id, observed_at);
CREATE TABLE IF NOT EXISTS local_deals (id INTEGER PRIMARY KEY AUTOINCREMENT, marketplace TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, current_price_cents INTEGER NOT NULL, reference_price_cents INTEGER NOT NULL, drop_percent REAL NOT NULL, observation_count INTEGER NOT NULL, found_at TEXT NOT NULL, provisional INTEGER NOT NULL DEFAULT 1, evidence TEXT NOT NULL DEFAULT 'marketplace', declared_reference_cents INTEGER, reference_capped INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_local_deals_recent ON local_deals(marketplace, external_id, found_at);
CREATE TABLE IF NOT EXISTS crawl_state (marketplace TEXT NOT NULL, seed_key TEXT NOT NULL, page_number INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, PRIMARY KEY (marketplace, seed_key));
CREATE TABLE IF NOT EXISTS source_health (marketplace TEXT PRIMARY KEY, failure_count INTEGER NOT NULL DEFAULT 0, paused_until TEXT, last_error TEXT, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS marketplace_status (marketplace TEXT PRIMARY KEY, last_success TEXT, last_error TEXT, last_attempt TEXT NOT NULL, last_products INTEGER NOT NULL DEFAULT 0, last_categories INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS watchlist (marketplace TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, target_price_cents INTEGER, created_at TEXT NOT NULL, PRIMARY KEY (marketplace, external_id));
CREATE TABLE IF NOT EXISTS watch_alerts (marketplace TEXT NOT NULL, external_id TEXT NOT NULL, price_cents INTEGER NOT NULL, notified_at TEXT NOT NULL, PRIMARY KEY (marketplace, external_id));
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS product_groups (group_key TEXT PRIMARY KEY, title TEXT NOT NULL, cheapest_marketplace TEXT NOT NULL, cheapest_external_id TEXT NOT NULL, cheapest_price_cents INTEGER NOT NULL, priciest_price_cents INTEGER NOT NULL, savings_percent REAL NOT NULL, savings_cents INTEGER NOT NULL, offers_json TEXT NOT NULL, computed_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_product_groups_savings ON product_groups(savings_percent DESC);
CREATE INDEX IF NOT EXISTS idx_product_groups_cheapest ON product_groups(cheapest_marketplace, cheapest_external_id);
CREATE TABLE IF NOT EXISTS product_group_offers (marketplace TEXT NOT NULL, external_id TEXT NOT NULL, group_key TEXT NOT NULL, price_cents INTEGER NOT NULL, PRIMARY KEY (marketplace, external_id));
CREATE INDEX IF NOT EXISTS idx_group_offers_key ON product_group_offers(group_key);
-- Bildirim defteri: aynı ürün için tekrar tekrar Telegram mesajı atılmasını
-- engeller. Ürün indirimde kaldığı sürece her turda (25-45 dk) yeni bir kayıt
-- oluşuyordu; bu tablo "en son hangi fiyatla ne zaman haber verdik" bilgisini
-- tutar ve bekleme süresi dolmadan aynı ürüne mesaj attırmaz.
CREATE TABLE IF NOT EXISTS notification_log (marketplace TEXT NOT NULL, external_id TEXT NOT NULL, kind TEXT NOT NULL, price_cents INTEGER NOT NULL, notified_at TEXT NOT NULL, PRIMARY KEY (marketplace, external_id, kind));
CREATE INDEX IF NOT EXISTS idx_notification_recent ON notification_log(notified_at);
`;
