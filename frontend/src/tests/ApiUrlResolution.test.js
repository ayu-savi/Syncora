import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveApiBaseUrl } from '../api/client.js';
import { resolveSocketUrl } from '../api/socket.js';

describe('API & Socket Base URL Dynamic Resolution', () => {
  const originalLocation = window.location;

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
      configurable: true,
    });
  });

  function setWindowLocation(hostname, protocol = 'http:') {
    delete window.location;
    window.location = {
      hostname,
      protocol,
      origin: `${protocol}//${hostname}:5173`,
    };
  }

  it('resolves API base URL to localhost:5000 when frontend runs on localhost', () => {
    setWindowLocation('localhost');
    expect(resolveApiBaseUrl()).toBe('http://localhost:5000/api');
    expect(resolveSocketUrl()).toBe('http://localhost:5000');
  });

  it('resolves API base URL to 127.0.0.1:5000 when frontend runs on 127.0.0.1', () => {
    setWindowLocation('127.0.0.1');
    expect(resolveApiBaseUrl()).toBe('http://127.0.0.1:5000/api');
    expect(resolveSocketUrl()).toBe('http://127.0.0.1:5000');
  });

  it('resolves API base URL to mobile LAN IP when accessed via 10.x.x.x network', () => {
    setWindowLocation('10.210.182.63');
    expect(resolveApiBaseUrl()).toBe('http://10.210.182.63:5000/api');
    expect(resolveSocketUrl()).toBe('http://10.210.182.63:5000');
  });

  it('resolves API base URL to LAN IP when accessed via 192.168.x.x Wi-Fi network', () => {
    setWindowLocation('192.168.1.120');
    expect(resolveApiBaseUrl()).toBe('http://192.168.1.120:5000/api');
    expect(resolveSocketUrl()).toBe('http://192.168.1.120:5000');
  });

  it('preserves HTTPS protocol if frontend is served over HTTPS', () => {
    setWindowLocation('syncora.lan', 'https:');
    expect(resolveApiBaseUrl()).toBe('https://syncora.lan:5000/api');
    expect(resolveSocketUrl()).toBe('https://syncora.lan:5000');
  });
});

