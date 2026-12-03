/** What a test of this package needs from the machine, as the reason node:test's `skip` gives when it is missing. */
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';

/** The stories play in Playwright's Chromium, which `pnpm exec playwright install chromium` brings. */
export const noChromium: string | false = existsSync(chromium.executablePath()) ? false : "no Chromium for Playwright on this machine: pnpm exec playwright install chromium";
