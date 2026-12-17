/* Run by hand: npm run backup, npm run restore -- 20261218-0300 */
import { backup, listBackups, restore } from './backup'
const [cmd, arg] = process.argv.slice(2)
if (cmd === 'backup') console.log('Saved to', backup())
else if (cmd === 'restore' && arg) console.log('Restored. What it replaced is in', restore(arg))
else console.log(`Backups: ${listBackups().join(', ') || 'none yet'}\nUse: npm run backup, or (with the server stopped) npm run restore -- <name>`)
