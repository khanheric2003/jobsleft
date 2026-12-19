import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { submitManualJob } from '../../src/backend/services/discovery.js';
import { bulkImportJobs, extractJobCodeFromUrl } from '../../src/backend/services/live-discovery.js';
import { JsonStore } from '../../src/backend/storage/json-store.js';

describe('job deduplication & job codes', () => {
  it('extracts career job codes from Cisco and ATS URLs', () => {
    expect(
      extractJobCodeFromUrl('https://careers.cisco.com/global/en/job/2019397/Software-Developer'),
    ).toBe('2019397');
    expect(
      extractJobCodeFromUrl('https://careers.cisco.com/global/en/job/2028996/Software-Developer'),
    ).toBe('2028996');
  });

  it('keeps two different Cisco Software Developer jobs separate and appends job code after "-"', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jobsleft-dedupe-'));
    const store = new JsonStore(tmpDir);
    await store.init();

    const bulkRes = await bulkImportJobs(store, [
      {
        title: 'Software Developer',
        company: 'Cisco',
        url: 'https://careers.cisco.com/global/en/job/2019397/Software-Developer',
        description:
          'Work on optical networking firmware, embedded C++ routing protocols, telemetry pipelines, and automated hardware validation across Cisco switching platforms.',
      },
      {
        title: 'Software Developer',
        company: 'Cisco',
        url: 'https://careers.cisco.com/global/en/job/2028996/Software-Developer',
        description:
          'Build cloud security microservices in Python and Go, Kubernetes threat detection dashboards, zero-trust identity APIs, and distributed analytics.',
      },
    ]);

    expect(bulkRes.ingestedCount).toBe(2);
    expect(bulkRes.totalJobs).toBe(2);
    const titles = bulkRes.jobs.map((j) => j.title).sort();
    expect(titles).toEqual(['Software Developer - 2019397', 'Software Developer - 2028996']);

    // Also verify manual submission keeps a 3rd distinct req separate
    const manualJob = await submitManualJob(store, {
      title: 'Software Developer',
      company: 'Cisco',
      url: 'https://careers.cisco.com/global/en/job/2035555/Software-Developer',
      description:
        'Develop Webex frontend React applications, WebRTC media pipelines, accessibility tooling, and real-time collaborative whiteboard canvases.',
    });
    expect(manualJob.title).toBe('Software Developer - 2035555');
    const finalData = await store.read();
    expect(finalData.jobs).toHaveLength(3);

    store.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });
});
