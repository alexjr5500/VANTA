import sharp from 'sharp';
import {imageConfig,validateImageRequest,normalizeImage,checkImageSafety} from '../ai/v-ai-image';
jest.mock('../prisma',()=>({prisma:{}}));
test('image inputs are bounded and reject unsupported dimensions and data URLs',()=>{
 expect(validateImageRequest({prompt:'A garden',size:'1024x1024'})).toMatchObject({prompt:'A garden'});
 expect(validateImageRequest({prompt:'x',size:'auto'})).toBeNull();
 expect(validateImageRequest({prompt:'x',size:'1024x1024',image:'data:image/png;base64,AAAA'})).toBeNull();
 expect(validateImageRequest({prompt:'x'.repeat(2001),size:'1024x1024'})).toBeNull();
});
test('configuration fails closed without explicit safety approval',()=>{
 const previous={...process.env};
 try{Object.assign(process.env,{VAI_IMAGE_ENABLED:'true',VAI_IMAGE_SAFETY_APPROVED:'false',OPENAI_API_KEY:'test',VAI_OPENAI_IMAGE_MODEL:'gpt-image-2.5-flare',VAI_IMAGE_DAILY_REQUEST_CAP:'3',VAI_IMAGE_DAILY_BUDGET_MICROS:'1000000',VAI_IMAGE_RESERVATION_MICROS:'200000'});expect(imageConfig()).toBeNull();process.env.VAI_IMAGE_SAFETY_APPROVED='true';expect(imageConfig()?.edit).toBe(process.env.VAI_IMAGE_EDIT_ENABLED==='true');}
 finally{process.env=previous;}
});
test('normalizes a synthetic raster and rejects non-raster files',async()=>{
 const png=await sharp({create:{width:64,height:32,channels:3,background:'#000000'}}).png().toBuffer();
 const result=await normalizeImage(png);expect((await sharp(result).metadata()).format).toBe('png');
 await expect(normalizeImage(Buffer.from('<svg></svg>'))).rejects.toThrow();
});
test('flagged child-safety result never proceeds to general moderation',async()=>{
 const spy=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({results:[{flagged:true}]})));
 try{expect(await checkImageSafety('test',Buffer.from('synthetic'),new AbortController().signal)).toBe(false);expect(spy).toHaveBeenCalledTimes(1);}finally{spy.mockRestore();}
});
