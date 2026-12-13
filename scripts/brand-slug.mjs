/**
 * The filename stem of a build: the product's own name, slugged.
 *
 * A branded variant must not hand the user `jobmatchai-1.1.0-contract.zip` for something that calls
 * itself Otomuzo Job. With no overlay — the public build — the base package name is right.
 */
import fs from 'node:fs';
import path from 'node:path';

export default function brandSlug(overlay) {
  if (overlay) {
    const brandPath = path.join(overlay, 'brand.json');
    if (fs.existsSync(brandPath)) {
      const brand = JSON.parse(fs.readFileSync(brandPath, 'utf8'));
      const name = (brand.manifest && (brand.manifest.short_name || brand.manifest.name))
        || (brand.panel && brand.panel.name) || '';
      const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (slug) return slug;
    }
  }
  try {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    return String(pkg.name || 'extension').replace(/[^a-z0-9]+/gi, '').toLowerCase();
  } catch (e) {
    return 'extension';
  }
}
