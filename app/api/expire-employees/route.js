import {NextResponse} from 'next/server';
import {db} from '../../../lib/db';
import {withApiErrors} from '../../../lib/api';
export const dynamic='force-dynamic';
async function handleGET(req){
 const secret=process.env.CRON_SECRET;
 if(!secret||req.headers.get('authorization')!=='Bearer '+secret){
  return NextResponse.json({error:'Unauthorized'},{status:401});
 }
 // The shared database entry point performs the atomic cleanup.
 await db();
 return NextResponse.json({ok:true});
}
export const GET=withApiErrors(handleGET);
