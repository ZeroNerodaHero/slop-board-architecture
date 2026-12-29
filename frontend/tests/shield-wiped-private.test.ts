import { holdsEveryStep, nextAccount } from './shield-wiped-rig.ts'

holdsEveryStep((work) => !work.includes('group'))
nextAccount()
