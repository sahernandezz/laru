/** What a test of the desktop app needs from the machine, as the reason node:test's `skip` gives when it is missing. */
import { existsSync } from 'node:fs';

/** macOS's login shell, which the PATH line is read by there; a Linux machine may not have it. */
export const noZsh: string | false = existsSync('/bin/zsh') ? false : 'no /bin/zsh on this machine';
