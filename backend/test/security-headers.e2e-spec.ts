
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';



const ALLOWED = 'http://localhost:3001';
const ALLOWED_TOO = 'http://localhost:3002';
const BLOCKED = 'https://evil.example';




describe('Security headers and CORS (e2e)', () => {
  let app: INestApplication;

  const server = () => app.getHttpServer();
  const preflight = (origin: string) =>
    request(server())
      .options('/api/v1/auth/login')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });




  describe('CORS', () => {
    it('answers a preflight from an allowed origin, with credentials', async () => {
      const res = await preflight(ALLOWED).expect(204);

      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['access-control-allow-methods']).toContain('PATCH');
      expect(res.headers['access-control-allow-headers']).toContain('Authorization');
      expect(res.headers['access-control-allow-headers']).toContain('Idempotency-Key');
      expect(res.headers['access-control-max-age']).toBe('600');
    });

    it('accepts every origin listed in CORS_ORIGINS', async () => {
      const res = await preflight(ALLOWED_TOO).expect(204);

      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_TOO);
    });

    it('gives a disallowed origin no Allow-Origin header on a preflight', async () => {
      const res = await preflight(BLOCKED);

      // Without Allow-Origin the browser refuses the response. 
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });


    it('adds the CORS headers to a normal request from an allowed origin', async () => {
      const res = await request(server()).get('/health').set('Origin', ALLOWED).expect(200);

      expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers.vary).toContain('Origin');
    });


    it('gives a disallowed origin no Allow-Origin header on a normal request', async () => {
      // The server still answers: the browser is what enforces CORS.
      const res = await request(server()).get('/health').set('Origin', BLOCKED).expect(200);

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('does not accept a look-alike origin', async () => {
      for (const origin of [`${ALLOWED}.evil.example`, 'http://localhost:30011']) {
        const res = await preflight(origin);
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
      }
    });

    it('serves a request with no Origin header (curl, mobile app, server) normally', async () => {
      const res = await request(server()).get('/health').expect(200);

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('helmet', () => {
    it('sends the security headers and hides X-Powered-By on /health', async () => {
      const res = await request(server()).get('/health').expect(200);

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['content-security-policy']).toBeDefined();
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('sends them on error responses too', async () => {
      const res = await request(server()).get('/api/v1/does-not-exist').expect(404);

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});