-- =====================================================
-- CARBON WALLET - backend/schema.sql
-- Creates the database and the two tables.
-- Run once. Safe to run again (it will not delete data).
-- =====================================================

CREATE DATABASE IF NOT EXISTS carbon_wallet_app
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE carbon_wallet_app;


-- -----------------------------------------------------
-- TABLE 1: users
-- One row per registered person.
-- The password is NEVER stored. Only a scrambled "hash" of it is.
-- -----------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    name          VARCHAR(100) NOT NULL,
    email         VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);


-- -----------------------------------------------------
-- TABLE 2: commutes
-- One row per recorded journey. Each journey belongs to one user.
-- Transport values are lowercase, same as the frontend.
-- -----------------------------------------------------
CREATE TABLE IF NOT EXISTS commutes (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    user_id     INT NOT NULL,
    travel_date DATE NOT NULL,
    transport   ENUM('walking', 'bicycle', 'bus', 'metro',
                     'motorcycle', 'car', 'carpool') NOT NULL,
    distance    DECIMAL(7,3) NOT NULL,      -- kilometres
    emissions   DECIMAL(10,6) NOT NULL,     -- kg CO2e (calculated by the server)
    points      INT NOT NULL,               -- reward points (calculated by the server)
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                ON UPDATE CURRENT_TIMESTAMP,

    CONSTRAINT fk_commutes_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE,                  -- deleting a user deletes their commutes

    CONSTRAINT chk_distance
        CHECK (distance >= 0.1 AND distance <= 1000),

    INDEX idx_commutes_user_date (user_id, travel_date)
);