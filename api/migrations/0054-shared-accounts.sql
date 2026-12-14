ALTER TABLE admin_accounts
    ADD COLUMN admin_level text NOT NULL DEFAULT 'view' CHECK (admin_level IN ('none', 'view', 'edit')),
    ADD COLUMN stats_level text NOT NULL DEFAULT 'view' CHECK (stats_level IN ('none', 'view', 'edit'));
