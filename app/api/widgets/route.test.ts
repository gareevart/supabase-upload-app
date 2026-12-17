/** @jest-environment node */
import {NextRequest} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {POST} from './route';
jest.mock('@supabase/supabase-js', () => ({createClient:jest.fn()}));
jest.mock('@/app/auth/withApiKeyAuth', () => ({
  withAuth:(handler:any) => (request:any) => handler(request,{id:'owner-fixture'}),
}));

it.each([false,true])('requires consent after saving, and reports an enable failure (%s)', async failed => {
  const row = {id:'widget-fixture',user_id:'owner-fixture',title:'Counter',permissions:['profile','storage']};
  const insert = jest.fn().mockReturnValue({select:()=>({single:async()=>({data:row,error:null})})});
  const upsert = jest.fn().mockResolvedValue({error:failed ? {message:'fixture'} : null});
  (createClient as jest.Mock).mockReturnValue({from:(table:string)=>table==='user_widgets'?{insert}:{upsert}});
  const log = jest.spyOn(console,'error').mockImplementation(()=>{});
  try {
    const response = await POST(new NextRequest('https://gareev.work/api/widgets',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({title:row.title,html:'<button>0</button>',permissions:row.permissions,is_public:false})
    }) as never);
    expect(response.status).toBe(201);
    expect(insert).toHaveBeenCalledWith([expect.objectContaining({permissions:row.permissions,is_public:false})]);
    expect(upsert).toHaveBeenCalledWith([{user_id:row.user_id,widget_id:row.id,permissions:[],enabled:true}]);
    expect(await response.json()).toEqual(failed ? {data:row,warning:'widgetNotEnabled'} : {data:row});
  } finally {log.mockRestore();}
});
