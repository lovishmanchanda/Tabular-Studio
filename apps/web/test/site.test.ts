import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const web = path.resolve(import.meta.dirname, '..');
const read = (file: string): string => fs.readFileSync(path.join(web, file), 'utf8');

/** The headers of the hosted site, from the first block of public/_headers. */
function hostedHeaders(): Record<string, string> {
  const block = read('public/_headers')
    .split(/\n(?=\S)/)
    .find((b) => b.startsWith('/*'));
  const out: Record<string, string> = {};
  for (const line of (block ?? '').split('\n').slice(1)) {
    const at = line.indexOf(':');
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

describe('the security headers', () => {
  const headers = hostedHeaders();

  it('keep the page cross-origin isolated, which Stop needs', () => {
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(headers['Cross-Origin-Embedder-Policy']).toBe('require-corp');
  });

  it('forbid sniffing, framing and sending a referrer, and switch off device features', () => {
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Referrer-Policy']).toBe('no-referrer');
    expect(headers['Permissions-Policy']).toMatch(/camera=\(\).*microphone=\(\).*geolocation=\(\)/);
  });

  it('allow only the site itself, with no inline script, no eval and no other hosts', () => {
    const csp = headers['Content-Security-Policy'] ?? '';
    expect(csp).toMatch(/default-src 'self'/);
    expect(csp).toMatch(/script-src 'self' 'wasm-unsafe-eval'(;|$)/);
    expect(csp).toMatch(/connect-src 'self'(;|$)/);
    expect(csp).toMatch(/object-src 'none'/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
    expect(csp).not.toMatch(/unsafe-inline|(?<!wasm-)unsafe-eval|https?:|\*/);
  });

  it('let built files be cached for good and the engine files be checked every time', () => {
    const text = read('public/_headers');
    expect(text).toMatch(/\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
    expect(text).toMatch(/\/engine\/\*\n\s+Cache-Control: no-cache/);
  });
});

describe('the page', () => {
  const html = read('index.html');

  it('has a title and a description for search results and shared links', () => {
    expect(html).toMatch(/<title>[^<]{10,70}<\/title>/);
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{50,160}"/);
    expect(html).toMatch(/property="og:title"/);
    expect(html).toMatch(/name="theme-color"/);
  });

  it('runs no inline script, so the security policy can forbid it', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    for (const [, attributes, body] of scripts) {
      // A block of structured data for search engines is data, not code: the browser never runs it
      if (/type="application\/ld\+json"/.test(attributes ?? '')) {
        expect(() => JSON.parse(body ?? '')).not.toThrow();
        continue;
      }
      expect(attributes, 'every script must load a file').toMatch(/\bsrc=/);
      expect(body?.trim()).toBe('');
    }
  });

  // The site has no fixed address yet. Once a canonical link is added, everything that names an
  // address has to agree with it; until then nothing may name one.
  it('names one address everywhere, or none at all', () => {
    const site = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
    const robots = read('public/robots.txt');
    const sitemap = path.join(web, 'public/sitemap.xml');
    const data = JSON.parse(/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}') as Record<
      string,
      unknown
    >;
    expect(data['@type']).toBe('SoftwareApplication');
    if (site === undefined) {
      expect(html).not.toMatch(/og:url|og:image|twitter:image/);
      expect(data['url']).toBeUndefined();
      expect(robots).not.toMatch(/Sitemap:/);
      expect(fs.existsSync(sitemap)).toBe(false);
      return;
    }
    expect(site).toMatch(/^https:\/\/.+\/$/);
    expect(html).toMatch(new RegExp(`property="og:url"\\s+content="${site}"`));
    expect(fs.readFileSync(sitemap, 'utf8')).toContain(`<loc>${site}</loc>`);
    expect(robots).toContain(`Sitemap: ${site}sitemap.xml`);
    const image = /property="og:image"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(image).toBe(`${site}social-card.png`);
    expect(data['url']).toBe(site);
  });

  it('has a social preview picture of the size the sites ask for', () => {
    const png = fs.readFileSync(path.join(web, 'public/social-card.png'));
    expect(png.readUInt32BE(16)).toBe(1200); // width, from the PNG header
    expect(png.readUInt32BE(20)).toBe(630);
  });

  it('points only at files that exist', () => {
    for (const [, href] of html.matchAll(/(?:href|src)="(\/[^"]+)"/g)) {
      const file = href as string;
      if (file.startsWith('/src/')) expect(fs.existsSync(path.join(web, file.slice(1)))).toBe(true);
      else expect(fs.existsSync(path.join(web, 'public', file.slice(1))), file).toBe(true);
    }
  });

  it('has a page for addresses that do not exist, and a robots file', () => {
    expect(read('public/404.html')).toMatch(/Page not found/);
    expect(read('public/robots.txt')).toMatch(/User-agent: \*/);
  });
});

describe('the weight of the page', () => {
  it('keeps the images to the size they are shown at', () => {
    const size = (file: string): number => fs.statSync(path.join(web, file)).size;
    expect(size('public/favicon.png')).toBeLessThan(8_000);
    expect(size('public/favicon.svg')).toBeLessThan(2_000);
    expect(size('src/assets/tabular-studio-mark.svg')).toBeLessThan(2_000);
  });

  it('does not bundle the schema compiler into the page', () => {
    const sources = fs
      .readdirSync(path.join(web, 'src'), { recursive: true })
      .map(String)
      .filter((f) => /\.tsx?$/.test(f));
    for (const file of sources) {
      const code = read(`src/${file}`);
      expect(code, file).not.toMatch(/validatePipeline|validateStructure|from 'ajv/);
    }
  });
});

describe('accessibility rules the screens must keep', () => {
  const sources = fs
    .readdirSync(path.join(web, 'src'), { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.tsx'));

  it('lets keyboard users reach every scrolling table, and names it', () => {
    for (const file of sources) {
      const code = read(`src/${file}`);
      expect(code, file).not.toMatch(/className="table-wrap">/);
      expect(code, file).not.toMatch(/className="scroll-x">/);
    }
  });

  it('gives every table header cell some text', () => {
    for (const file of sources)
      expect(read(`src/${file}`), file).not.toMatch(/<th\s*\/>|<th><\/th>/);
  });

  it('names every progress bar', () => {
    for (const file of sources) {
      for (const [tag] of read(`src/${file}`).matchAll(/<[^>]*role="progressbar"[^>]*>/g))
        expect(tag, file).toMatch(/aria-label/);
    }
  });

  it('has one main landmark on the start screen and the shell', () => {
    expect(read('src/screens/Startup.tsx')).toMatch(/<main className="startup-inner">/);
    expect(read('src/components/Shell.tsx')).toMatch(/<main\b/);
  });
});
