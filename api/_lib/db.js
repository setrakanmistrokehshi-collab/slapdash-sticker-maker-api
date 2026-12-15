import mongoose from 'mongoose';

// Cached connection (global.mongoose pattern) so warm serverless invocations reuse one socket.
let cached = global.mongoose;
if (!cached) cached = global.mongoose = { conn: null, promise: null };

export async function connectDB() {
  if (cached.conn) return cached.conn;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  if (!cached.promise) {
    console.info('MongoDB: connecting...');
    cached.promise = mongoose
      .connect(uri, { bufferCommands: false, maxPoolSize: 5, serverSelectionTimeoutMS: 8000 })
      .then((m) => m);
  }
  try {
    cached.conn = await cached.promise;
    console.info('MongoDB: connected');
  } catch (err) {
    cached.promise = null; // allow retry on next request
    console.error('MongoDB: connection failed', err?.message);
    throw err;
  }
  return cached.conn;
}
