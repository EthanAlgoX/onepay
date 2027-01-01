CREATE TABLE merchant_stores (
  project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id),
  id TEXT NOT NULL,
  owner TEXT NOT NULL,
  source TEXT NOT NULL,
  store_hash TEXT NOT NULL,
  product_hash TEXT NOT NULL,
  store_label TEXT NOT NULL,
  product_label TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE UNIQUE INDEX merchant_stores_id_unique ON merchant_stores(id);
CREATE UNIQUE INDEX merchant_store_project ON merchant_stores(store_hash, project_id);
