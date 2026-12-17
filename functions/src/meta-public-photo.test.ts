import test from "node:test";
import assert from "node:assert/strict";
import { publishVerifiedMetaPhoto } from "./meta-page-draft.ts";

const page="1502064836325065", postId=page+"_67890", mediaId="12345";
const source={status:"unpublished_post" as const,postId,mediaId};
test("photo publishes the exact existing post once and reconciles an ambiguous HTTP response",async()=>{
 const order:string[]=[];
 const fake:typeof fetch=async (url,opts)=>{
   if(opts?.method==="POST"){
     order.push("post");
     assert.equal(String(url),"https://graph.facebook.com/v27.0/"+postId);
     assert.equal(String(opts.body),"is_published=true");
     throw Error("ambiguous transport");
   }
   order.push("get");
   return Response.json({id:postId,is_published:order.length>1});
 };
 assert.deepEqual(await publishVerifiedMetaPhoto(source,page,"v27.0","fixture",async ids=>{
   assert.deepEqual(ids,{postId,mediaId});order.push("claim");
 },fake), {...source,status:"published"});
 assert.deepEqual(order,["get","claim","post","get"]);
});
test("wrong Page, invalid preflight or failed persistence prevents public write", async()=>{
 let writes=0;
 const unexpected:typeof fetch=async(_u,o)=>{if(o?.method==="POST")writes++;return Response.json({id:postId,is_published:false});};
 const submit=()=>publishVerifiedMetaPhoto(source,page,"v27.0","fixture",async()=>{throw Error("pause or unavailable");},unexpected);
 assert.equal((await submit()).status,"needs_review");
 assert.equal((await publishVerifiedMetaPhoto({...source,postId:"123456_67890"},page,"v27.0","fixture",async()=>{},unexpected)).status,"needs_review");
 assert.equal(writes,0);
});
