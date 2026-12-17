import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChangelog } from '../web/changelog.mjs';

test('changelog preserves newest-first release history and joins wrapped descriptions', () => {
  const releases=parseChangelog('# Changelog\r\n\r\n## Unreleased\r\n- New feature\r\n  with details\r\n\r\n## v1.4.1 - 1.12.2026\r\n- Previous release\r\n');
  assert.deepEqual(releases,[
    {heading:'Unreleased',changes:['New feature with details']},
    {heading:'v1.4.1 - 1.12.2026',changes:['Previous release']},
  ]);
});

test('changelog groups nested bullets and keeps wrapped details under their parent', () => {
  const [release]=parseChangelog('## Unreleased\n- Optimizations:\n  - Faster reads\n    and exports\n  - Fewer retries\n- New shortcut');
  assert.deepEqual(release.changes,[
    {text:'Optimizations:',details:['Faster reads and exports','Fewer retries']},
    'New shortcut',
  ]);
});

test('changelog rejects missing version sections and invalid content explicitly', () => {
  assert.throws(()=>parseChangelog('# Changelog\nNo entries'),/no version sections/);
  assert.throws(()=>parseChangelog(null),/Invalid changelog content/);
  assert.throws(()=>parseChangelog('##   \n- Missing version'),/must not be empty/);
});
