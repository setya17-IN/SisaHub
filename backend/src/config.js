'use strict';

require('dotenv').config();

const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || '',
  supabaseUrl: (process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  supabaseJwtSecret: process.env.SUPABASE_JWT_SECRET || '',
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:3000',
  authDevMode:
    process.env.AUTH_DEV_MODE === 'true' && process.env.NODE_ENV !== 'production',
  nodeEnv: process.env.NODE_ENV || 'development',
};

module.exports = config;
