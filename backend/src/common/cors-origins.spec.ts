import { describe, expect, it } from 'vitest';
import { parseOrigins } from './cors-origins.js';

describe('parseOrigins', () => {
  it('returns a single origin', () => {
    expect(parseOrigins('http://localhost:3001')).toEqual(['http://localhost:3001']);
  });

  it('splits a comma-separated list, trims it and ignores empty entries', () => {
    expect(parseOrigins(' http://localhost:3001 ,, https://app.example.com ,')).toEqual([
      'http://localhost:3001',
      'https://app.example.com',
    ]);
  });

  it('strips a trailing slash and any path', () => {
    expect(parseOrigins('https://app.example.com/')).toEqual(['https://app.example.com']);
    expect(parseOrigins('https://app.example.com/some/page')).toEqual([
      'https://app.example.com',
    ]);
  });

  it('normalizes case and default ports', () => {
    expect(parseOrigins('HTTP://LOCALHOST:3001')).toEqual(['http://localhost:3001']);
    expect(parseOrigins('https://app.example.com:443')).toEqual(['https://app.example.com']);
  });

  it('removes duplicates', () => {
    expect(parseOrigins('http://localhost:3001,http://localhost:3001/')).toEqual([
      'http://localhost:3001',
    ]);
  });

  it('rejects a wildcard, because the API uses cookies', () => {
    expect(() => parseOrigins('*')).toThrow("'*' is not allowed");
    expect(() => parseOrigins('http://localhost:3001,*')).toThrow("'*' is not allowed");
  });

  it('rejects an entry that is not a URL', () => {
    expect(() => parseOrigins('localhost:3001')).toThrow('must use http or https');
    expect(() => parseOrigins('not a url')).toThrow('invalid origin');
  });

  it('rejects a protocol other than http or https', () => {
    expect(() => parseOrigins('ftp://files.example.com')).toThrow('must use http or https');
  });

  it('rejects a list with no origins in it', () => {
    expect(() => parseOrigins(' , ')).toThrow('has no origins');
  });
});