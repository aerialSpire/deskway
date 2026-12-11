// Which terminals run a program to be handled, and which are at work: the dot on the AI tool, the home page's cards, the
// sidebar and the AI page all ask here.
import { terminalStatus } from '../../ui/terminal/terminal-groups.js';

const inState = (state) => (rows) => rows.filter((row) => !row.away && terminalStatus(row) === state);
export const toHandle = inState('waiting');
export const atWork = inState('working');
export const programs = (rows) => rows.filter((row) => !row.away && row.program);
