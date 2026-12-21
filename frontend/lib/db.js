const { Pool } = require('pg');
const { hashPassword } = require('./passwords');

function cleanConnectionString(raw) {
  if (!raw) return raw;
  try {
    const url = new URL(raw);
    url.searchParams.delete('sslmode');
    url.searchParams.delete('supa');
    return url.toString();
  } catch {
    return raw;
  }
}

const pool = new Pool({
  connectionString: cleanConnectionString(process.env.POSTGRES_URL),
  ssl: process.env.POSTGRES_URL && process.env.POSTGRES_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false },
  // Every warm function instance holds its own pool and Vercel scales instances out freely,
  // so keep each one small to avoid exhausting Postgres connections.
  max: 3,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
});

let schemaReady = null;

// The first time the users table exists it is empty. Create the two accounts that were already
// signing in with the Vercel passwords, keeping those passwords, so nobody is locked out. After
// that the accounts are managed in Settings and the passwords here are no longer used for them.
async function seedFirstUsers() {
  const existing = await pool.query('SELECT 1 FROM users LIMIT 1');
  if (existing.rowCount > 0) return;
  const seeds = [
    ['mikimyatnoe', 'superadmin', process.env.ADMIN_PASSWORD],
    ['aeindraaung', 'japan', process.env.JAPAN_ADMIN_PASSWORD],
  ];
  for (const [username, role, password] of seeds) {
    if (!password) continue;
    await pool.query(
      'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING',
      [username, await hashPassword(password), role]
    );
  }
}

function ensureSchema() {
  if (!schemaReady) {
    schemaReady = pool.query(`
      CREATE TABLE IF NOT EXISTS price_quotes (
        id SERIAL PRIMARY KEY,
        items_json TEXT NOT NULL,
        markup_percent REAL NOT NULL,
        delivery_fee REAL NOT NULL,
        total REAL NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS qr_codes (
        id SERIAL PRIMARY KEY,
        url TEXT NOT NULL,
        label TEXT,
        theme TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `))
    .then(() => pool.query(`
      ALTER TABLE qr_codes
        ADD COLUMN IF NOT EXISTS card_theme TEXT,
        ADD COLUMN IF NOT EXISTS dot_color TEXT,
        ADD COLUMN IF NOT EXISTS created_by TEXT NOT NULL DEFAULT 'superadmin',
        ADD COLUMN IF NOT EXISTS show_handle BOOLEAN NOT NULL DEFAULT false
    `))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS japan_quotes (
        id SERIAL PRIMARY KEY,
        gift_cost REAL NOT NULL,
        japan_fee REAL NOT NULL,
        thailand_fee REAL NOT NULL,
        total REAL NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY DEFAULT 1,
        rate_thb_to_jpy REAL,
        rate_thb_to_mmk REAL,
        rate_mmk_to_jpy REAL,
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        CONSTRAINT settings_single_row CHECK (id = 1)
      )
    `)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS items (
        id SERIAL PRIMARY KEY,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        menu_price REAL NOT NULL,
        original_cost REAL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    // Catalog fields that feed the public landing page menu (see routes/public.js).
    .then(() => pool.query(`
      ALTER TABLE items
        ADD COLUMN IF NOT EXISTS item_code TEXT,
        ADD COLUMN IF NOT EXISTS description TEXT,
        ADD COLUMN IF NOT EXISTS item_group TEXT,
        ADD COLUMN IF NOT EXISTS photo_data TEXT,
        ADD COLUMN IF NOT EXISTS photo_mime TEXT,
        ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS photo_name TEXT
    `))
    // Thailand and Japan have separate catalogs: every item belongs to one country.
    .then(() => pool.query(`
      ALTER TABLE items ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'thailand'`))
    // Item IDs only have to be unique inside a country (both can have a CK01).
    .then(() => pool.query(`DROP INDEX IF EXISTS items_item_code_unique`))
    .then(() => pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS items_country_item_code_unique
        ON items (country, item_code) WHERE item_code IS NOT NULL`))
    // Item types (Cake, Bouquet, ...) are managed on the Items page. `code` is the Item ID prefix.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS item_types (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        code TEXT NOT NULL UNIQUE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    .then(() => pool.query(`
      INSERT INTO item_types (name, code)
      SELECT v.name, v.code FROM (VALUES ('Cake', 'CK'), ('Bouquet', 'BQ'), ('Balloons', 'BL')) AS v(name, code)
      WHERE NOT EXISTS (SELECT 1 FROM item_types)`))
    // One-time: add the rest of the website menu's types. The flag keeps types you later delete
    // or rename from coming back.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS schema_flags (name TEXT PRIMARY KEY)`))
    // One-time: the remaining quick-pick item types for Thailand gifts.
    .then(() => pool.query(`
      WITH flag AS (
        INSERT INTO schema_flags (name) VALUES ('item_types_gifts_v1') ON CONFLICT DO NOTHING RETURNING 1
      )
      INSERT INTO item_types (name, code)
      SELECT v.name, v.code
      FROM (VALUES ('Dior Lipstick', 'DL'), ('Polaroid Photos', 'PP'), ('Photo Frame', 'PF')) AS v(name, code)
      WHERE EXISTS (SELECT 1 FROM flag)
      ON CONFLICT DO NOTHING`))
    .then(() => pool.query(`
      WITH flag AS (
        INSERT INTO schema_flags (name) VALUES ('item_types_menu_v1') ON CONFLICT DO NOTHING RETURNING 1
      )
      INSERT INTO item_types (name, code)
      SELECT v.name, v.code
      FROM (VALUES
        ('Photo Giftbox', 'PB'), ('Customized T-Shirts', 'TS'), ('Snack Box', 'SB'),
        ('Pop Mart Blind Box', 'BX'), ('Chocolate Collection', 'CH'), ('QR Love Note', 'LN')
      ) AS v(name, code)
      WHERE EXISTS (SELECT 1 FROM flag)
      ON CONFLICT DO NOTHING`))

    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        customer_name TEXT NOT NULL,
        country TEXT NOT NULL,
        order_date DATE NOT NULL DEFAULT CURRENT_DATE,
        status TEXT NOT NULL DEFAULT 'pending',
        currency TEXT NOT NULL DEFAULT 'THB',
        revenue REAL NOT NULL DEFAULT 0,
        cost REAL NOT NULL DEFAULT 0,
        items_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `)).then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS orders_order_date ON orders (order_date DESC)
    `))
    .then(() => pool.query(`
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS channel TEXT,
        ADD COLUMN IF NOT EXISTS selling_price REAL
    `)).then(() => pool.query(`
      UPDATE orders SET selling_price = revenue, revenue = revenue - cost
      WHERE selling_price IS NULL
    `)).then(() => pool.query(`
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS order_no TEXT,
        ADD COLUMN IF NOT EXISTS quotation_id INTEGER,
        ADD COLUMN IF NOT EXISTS recipient TEXT,
        ADD COLUMN IF NOT EXISTS recipient_phone TEXT,
        ADD COLUMN IF NOT EXISTS delivery_date DATE,
        ADD COLUMN IF NOT EXISTS delivery_address TEXT,
        ADD COLUMN IF NOT EXISTS delivery_note TEXT
    `)).then(() => pool.query(`
      -- Give orders made before order numbers existed an "SCG-YYYYMMDD-NNN" number, numbered
      -- by creation day in Bangkok. Deterministic, so two cold starts running it at once agree.
      UPDATE orders o SET order_no = n.no
      FROM (
        SELECT id,
               'SCG-' || to_char(COALESCE(created_at, NOW()) AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' ||
               lpad(row_number() OVER (
                 PARTITION BY to_char(COALESCE(created_at, NOW()) AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD')
                 ORDER BY id
               )::text, 3, '0') AS no
        FROM orders WHERE order_no IS NULL
      ) n
      WHERE o.id = n.id
    `)).then(() => pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS orders_order_no ON orders (order_no) WHERE order_no IS NOT NULL
    `)).then(() => pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS orders_quotation_id ON orders (quotation_id) WHERE quotation_id IS NOT NULL
    `))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS quotations (
        id SERIAL PRIMARY KEY,
        quote_no TEXT,
        customer_name TEXT NOT NULL,
        channel TEXT NOT NULL,
        quote_date DATE NOT NULL DEFAULT CURRENT_DATE,
        order_place TEXT NOT NULL,
        items_json TEXT NOT NULL DEFAULT '[]',
        total_thb REAL NOT NULL DEFAULT 0,
        original_thb REAL NOT NULL DEFAULT 0,
        revenue_thb REAL NOT NULL DEFAULT 0,
        total_mmk REAL,
        total_jpy REAL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `)).then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS quotations_created_at ON quotations (created_at DESC)
    `)).then(() => pool.query(`
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS quote_no TEXT
    `)).then(() => pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS quotations_quote_no ON quotations (quote_no)
      WHERE quote_no IS NOT NULL
    `))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS expenses (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
        cost REAL NOT NULL DEFAULT 0,
        unit TEXT,
        currency TEXT NOT NULL DEFAULT 'THB',
        details TEXT,
        recurrence TEXT NOT NULL DEFAULT 'one_time',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `)).then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS expenses_expense_date ON expenses (expense_date DESC)
    `))
    // How much of a partially paid order the customer has paid so far (in the order's currency). The
    // amount still to pay is the selling price minus this. Only set while the status is partially_paid.
    .then(() => pool.query(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS amount_paid REAL`))
    // So Chic Board: every order is a ticket in one of todo / in_progress / done / closed.
    // `status` on an order now only says how much has been paid (pending = unpaid,
    // partially_paid, paid); delivery progress lives in board_stage.
    .then(() => pool.query(`
      ALTER TABLE orders
        ADD COLUMN IF NOT EXISTS board_stage TEXT NOT NULL DEFAULT 'todo',
        ADD COLUMN IF NOT EXISTS board_position DOUBLE PRECISION NOT NULL DEFAULT (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)
    `))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS schema_flags (name TEXT PRIMARY KEY)`))
    .then(() => pool.query(`
      -- One time: all orders that exist when the board is introduced go to Closed, and the old
      -- in_progress / delivered statuses (now board stages) become plain "paid". Cancelled
      -- orders keep their status so they stay out of the totals.
      WITH flag AS (
        INSERT INTO schema_flags (name) VALUES ('board_v1') ON CONFLICT DO NOTHING RETURNING 1
      )
      UPDATE orders SET
        board_stage = 'closed',
        board_position = EXTRACT(EPOCH FROM COALESCE(created_at, NOW())) * 1000,
        status = CASE WHEN status IN ('in_progress', 'delivered') THEN 'paid' ELSE status END
      WHERE EXISTS (SELECT 1 FROM flag)`))
    .then(() => pool.query(`
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_fee_jpy INTEGER`))
    .then(() => pool.query(`
      ALTER TABLE quotations ADD COLUMN IF NOT EXISTS platform_fee_jpy INTEGER`))
    // Quotations: prices are typed in THB or JPY, and the customer can be quoted in THB, JPY or MMK.
    // The rates used are kept so a saved quotation never changes when Settings do.
    .then(() => pool.query(`
      ALTER TABLE quotations
        ADD COLUMN IF NOT EXISTS price_currency TEXT NOT NULL DEFAULT 'THB',
        ADD COLUMN IF NOT EXISTS pay_currency TEXT NOT NULL DEFAULT 'THB',
        ADD COLUMN IF NOT EXISTS total_pay REAL,
        ADD COLUMN IF NOT EXISTS rate_thb_to_jpy REAL,
        ADD COLUMN IF NOT EXISTS rate_thb_to_mmk REAL`))
    // Ticks on an order's item checklist (see the So Chic Board ticket). Keys look like "2:Giftbox",
    // so if the items are edited later the old ticks simply stop matching.
    .then(() => pool.query(`
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS board_checks JSONB NOT NULL DEFAULT '[]'::jsonb`))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS board_comments (
        id SERIAL PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    .then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS board_comments_order ON board_comments (order_id, created_at)`))
    // Digital gift templates shown on the landing page's templates.html. Videos live in Supabase
    // Storage (or any https URL); only the URL is stored here.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS templates (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        occasion TEXT,
        categories TEXT[] NOT NULL DEFAULT '{}',
        price INTEGER,
        description TEXT,
        video_url TEXT,
        published BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    // Gift websites: one row per customer website, made from a template. The template files stay
    // untouched on the website; this row holds only what was changed for the customer.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS gift_sites (
        id SERIAL PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        template TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        order_id INTEGER,
        order_no TEXT,
        country TEXT,
        values_json TEXT NOT NULL DEFAULT '{}',
        published BOOLEAN NOT NULL DEFAULT FALSE,
        available_from TIMESTAMPTZ,
        available_until TIMESTAMPTZ,
        note TEXT,
        views INTEGER NOT NULL DEFAULT 0,
        last_viewed_at TIMESTAMPTZ,
        created_by TEXT NOT NULL DEFAULT 'superadmin',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    .then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS gift_sites_template ON gift_sites (template)`))
    // Website requests: a private link per order where the customer says what they want on their gift
    // website. The answers (and the photos they uploaded, kept in Supabase Storage) wait here until the
    // admin turns them into a draft website.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS site_requests (
        id SERIAL PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        order_id INTEGER,
        order_no TEXT,
        customer_name TEXT NOT NULL,
        country TEXT,
        status TEXT NOT NULL DEFAULT 'waiting',
        answers_json TEXT,
        uploads INTEGER NOT NULL DEFAULT 0,
        submissions INTEGER NOT NULL DEFAULT 0,
        site_id INTEGER,
        created_by TEXT NOT NULL DEFAULT 'superadmin',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        submitted_at TIMESTAMPTZ
      )`))
    // QR love notes: a printed card carries the same QR for everyone, which opens a password page.
    // The password written on the card finds the note, and the note says which customer page to open
    // and when it is available.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS qr_notes (
        id SERIAL PRIMARY KEY,
        customer_name TEXT NOT NULL,
        occasion TEXT NOT NULL DEFAULT 'other',
        password TEXT NOT NULL UNIQUE,
        destination_url TEXT NOT NULL,
        country TEXT,
        order_ref TEXT,
        note TEXT,
        available_from TIMESTAMPTZ,
        available_until TIMESTAMPTZ,
        opens INTEGER NOT NULL DEFAULT 0,
        last_opened_at TIMESTAMPTZ,
        created_by TEXT NOT NULL DEFAULT 'superadmin',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS qr_note_attempts (
        id SERIAL PRIMARY KEY,
        ip_hash TEXT NOT NULL,
        attempted_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    // Customer survey answers (public form at /survey, read in the admin under Feedback).
    // country comes from which link the customer used (?c=thailand / ?c=japan); NULL = not known.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS survey_responses (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        country TEXT,
        delivery TEXT NOT NULL,
        rating INTEGER NOT NULL,
        feedback TEXT,
        ip_hash TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    .then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS survey_responses_created ON survey_responses (created_at DESC)`))
    // The So Chic calendar: the team's own reminders and special days, shared by every admin. Order
    // delivery dates are read from orders, not stored here.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS calendar_events (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        event_date DATE NOT NULL,
        end_date DATE,
        kind TEXT NOT NULL DEFAULT 'reminder',
        note TEXT,
        repeat_yearly BOOLEAN NOT NULL DEFAULT FALSE,
        created_by TEXT NOT NULL DEFAULT 'superadmin',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    // Money moves THB <-> MMK <-> JPY (no direct THB/JPY account), so the typed rates are
    // THB->MMK and JPY->MMK; rate_thb_to_jpy is worked out from them when Settings is saved.
    .then(() => pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS rate_jpy_to_mmk REAL`))
    // THB selling rate: what a baht costs in kyat when a customer pays in baht for a yen order.
    .then(() => pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS rate_thb_sell_mmk REAL`))
    // Chit Chit was removed: drop its chat table.
    .then(() => pool.query(`DROP TABLE IF EXISTS chat_messages`))
    // User accounts. Roles: superadmin, thai, japan.
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`))
    .then(seedFirstUsers)
    // Items can have no price of their own (e.g. a cake design that is priced by its size), and
    // item types have a display order for the website menu (set by the menu book import).
    .then(() => pool.query(`ALTER TABLE items ALTER COLUMN menu_price DROP NOT NULL`))
    // One-time: a starter item (no price yet, hidden from the website) for each quick-pick gift type
    // that has no item at all in Thailand, so it shows in the quotation and order dropdowns.
    .then(() => pool.query(`
      WITH flag AS (
        INSERT INTO schema_flags (name) VALUES ('items_gifts_seed_v1') ON CONFLICT DO NOTHING RETURNING 1
      )
      INSERT INTO items (category, name, menu_price, original_cost, item_code, published, country)
      SELECT t.name, v.item_name, NULL, NULL, t.code || '01', FALSE, 'thailand'
      FROM (VALUES
        ('Cake', 'Cake'), ('Bouquet', 'Bouquet'), ('Dior Lipstick', 'Dior Lipstick'),
        ('Polaroid Photos', 'Polaroid Photos'), ('Photo Giftbox', 'Photo Giftbox'),
        ('Photo Frame', 'Photo Frame'), ('Customized T-Shirts', 'Customized T-Shirt')
      ) AS v(type_name, item_name)
      JOIN item_types t ON t.name = v.type_name
      WHERE EXISTS (SELECT 1 FROM flag)
        AND NOT EXISTS (SELECT 1 FROM items i WHERE i.country = 'thailand' AND i.category = t.name)
        AND NOT EXISTS (SELECT 1 FROM items i WHERE i.country = 'thailand' AND i.item_code = t.code || '01')`))
    .then(() => pool.query(`ALTER TABLE item_types ADD COLUMN IF NOT EXISTS sort_order INTEGER`))
    .then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS login_attempts (
        id SERIAL PRIMARY KEY,
        ip TEXT NOT NULL,
        attempted_at TIMESTAMPTZ DEFAULT NOW()
      )
    `)).then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS login_attempts_ip_time
        ON login_attempts (ip, attempted_at)
    `)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS customer_notes (
        country TEXT NOT NULL,
        sender_key TEXT NOT NULL,
        recipient_key TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL,
        PRIMARY KEY (country, sender_key, recipient_key)
      )`)).then(() => pool.query(`
      ALTER TABLE customer_notes ADD COLUMN IF NOT EXISTS anniversary DATE,
        ADD COLUMN IF NOT EXISTS phone TEXT,
        ADD COLUMN IF NOT EXISTS address1 TEXT,
        ADD COLUMN IF NOT EXISTS address2 TEXT`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS social_platforms (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      )`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS social_followers (
        id SERIAL PRIMARY KEY,
        platform_id INTEGER NOT NULL REFERENCES social_platforms (id),
        followers INTEGER NOT NULL,
        recorded_on DATE NOT NULL,
        created_by TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (platform_id, recorded_on)
      )`)).then(() => pool.query(`
      -- One time: the three platforms to start with.
      WITH flag AS (
        INSERT INTO schema_flags (name) VALUES ('social_seed_v1') ON CONFLICT DO NOTHING RETURNING 1
      )
      INSERT INTO social_platforms (name, sort_order)
      SELECT v.name, v.ord FROM (VALUES ('TikTok', 1), ('Facebook', 2), ('Instagram', 3)) AS v(name, ord)
      WHERE EXISTS (SELECT 1 FROM flag)`)).then(() => pool.query(`
      ALTER TABLE social_platforms ADD COLUMN IF NOT EXISTS tracks_likes BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS likes_flag BOOLEAN NOT NULL DEFAULT FALSE`)).then(() => pool.query(`
      ALTER TABLE social_followers ADD COLUMN IF NOT EXISTS likes INTEGER`)).then(() => pool.query(`
      -- One time: TikTok counts likes too (only TikTok). likes_flag marks the platforms already handled.
      UPDATE social_platforms SET tracks_likes = TRUE, likes_flag = TRUE WHERE lower(name) = 'tiktok' AND NOT likes_flag`)).then(() => pool.query(`
      UPDATE social_platforms SET likes_flag = TRUE WHERE NOT likes_flag`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS asset_folders (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id INTEGER,
        visibility TEXT NOT NULL DEFAULT 'all',
        created_by TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS assets (
        id SERIAL PRIMARY KEY,
        folder_id INTEGER,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        data TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'all',
        created_by TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`)).then(() => pool.query(`
      CREATE INDEX IF NOT EXISTS assets_folder ON assets (folder_id)`)).then(() => pool.query(`
      ALTER TABLE assets ADD COLUMN IF NOT EXISTS share_token TEXT,
        ADD COLUMN IF NOT EXISTS preview TEXT`)).then(() => pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS assets_share_token ON assets (share_token) WHERE share_token IS NOT NULL`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS customer_name_history (
        id SERIAL PRIMARY KEY,
        country TEXT NOT NULL,
        kind TEXT NOT NULL,
        from_key TEXT NOT NULL,
        old_name TEXT NOT NULL,
        new_name TEXT NOT NULL,
        changed_on DATE NOT NULL DEFAULT CURRENT_DATE
      )`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS customer_names (
        country TEXT NOT NULL,
        kind TEXT NOT NULL,
        person_key TEXT NOT NULL,
        name TEXT NOT NULL,
        PRIMARY KEY (country, kind, person_key)
      )`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS customer_birthdays (
        country TEXT NOT NULL,
        kind TEXT NOT NULL,
        person_key TEXT NOT NULL,
        birthday DATE NOT NULL,
        PRIMARY KEY (country, kind, person_key)
      )`)).then(() => pool.query(`
      CREATE TABLE IF NOT EXISTS customer_merges (
        country TEXT NOT NULL,
        kind TEXT NOT NULL,
        from_key TEXT NOT NULL,
        into_key TEXT NOT NULL,
        PRIMARY KEY (country, kind, from_key)
      )`));
  }
  return schemaReady;
}

module.exports = { pool, ensureSchema };