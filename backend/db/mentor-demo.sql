-- Adds the mentor demo account to an existing database without touching other data (seed.sql only runs on an empty DB).
-- Run: docker exec -i persoai-postgres psql -U persoai -d persoai < backend/db/mentor-demo.sql
INSERT INTO app_user (id, email, password_hash, display_name, class_name, consent_at, role) VALUES
  ('u-mentor', 'mentor@persoai.demo', '$2b$12$jXKtLlrw7RF//jSC1KcTY.eNoANM/d7zOBGqZcZXNcTefHYscgs1K', 'Cô Hà', 'Mentor', now(), 'mentor')
ON CONFLICT (email) DO NOTHING;
