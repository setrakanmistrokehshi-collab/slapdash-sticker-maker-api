import app from './index.js';

const port = Number(process.env.PORT) || 3000;

const server = app.listen(port, '0.0.0.0', () => {
  console.info(`API: listening on port ${port}`);
});

server.on('error', (error) => {
  console.error('API: failed to start', error.message);
  process.exitCode = 1;
});
