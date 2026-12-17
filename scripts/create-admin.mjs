import argon2 from 'argon2';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { User } from '../api/_models/index.js';

dotenv.config({ path: ['.env.local', '.env'] });

const [name, emailInput, password] = process.argv.slice(2);
const email = emailInput?.trim().toLowerCase();

if (!name || !email || !password) {
  console.error('Usage: npm run create-admin -- "<name>" "<email>" "<password>"');
  process.exit(1);
}

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('A valid email address is required.');
  process.exit(1);
}

if (password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
  console.error('Password must be 8-128 characters and contain a letter and a number.');
  process.exit(1);
}

const mongoUri = process.env.MONGODB_URI;
const hasPlaceholder = !mongoUri
  || mongoUri.includes('USER:PASSWORD')
  || mongoUri.includes('cluster0.xxxxx');

if (hasPlaceholder) {
  console.error('Set MONGODB_URI in .env to your real MongoDB Atlas connection string.');
  process.exit(1);
}

try {
  await mongoose.connect(mongoUri, {
    bufferCommands: false,
    serverSelectionTimeoutMS: 8000,
  });

  const existing = await User.findOne({ email }).select('+password');
  if (existing) {
    console.error('An account with this email already exists. Use the admin dashboard to change its role.');
    process.exitCode = 1;
  } else {
    const hash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    await User.create({
      name: name.trim().slice(0, 60),
      email,
      password: hash,
      role: 'admin',
    });
    console.info(`Admin account created for ${email}.`);
  }
} catch (error) {
  console.error('Could not create admin account:', error?.message || 'Unknown error');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
