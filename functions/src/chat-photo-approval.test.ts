import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { verifyChatPhotoApproval, verifyApprovedOffer } from "./chat-photo-approval.ts";
const key = generateKeyPairSync("ed25519");
const pub = key.publicKey.export({ type:"spki", format:"der" }).toString("base64url");
const sale = {code:"CHRISTMAS-SALE",percent:10,quantities:{hardwound:1}};
const scope = {version:1,id:"71534bf7-b8dd-5b7c-805c-8b1ebf6742a7",digest:"a".repeat(64),pageId:"1502064836325065",approvalRef:"Sentinel_123456789",expiresAt:2000,sale};
const raw=JSON.stringify(scope);
const signature=(value:string)=>sign(null,Buffer.from("EDTL:photo-approval:v1\n"+value),key.privateKey).toString("base64url");
test("accepts only the exact signed version while it is current",()=>{
  assert.deepEqual(verifyChatPhotoApproval(raw,signature(raw),pub,1000),scope);
  assert.equal(verifyChatPhotoApproval(raw.replace(sale.code,"WRONG"),signature(raw),pub,1000),null);
  assert.equal(verifyChatPhotoApproval(raw,signature(raw),pub,2000),null);
  assert.equal(verifyChatPhotoApproval(raw,signature(raw),"",1000),null);
});
test("signed approvals cannot switch Pages or add unrecognized fields",()=>{
  for(const bad of [{...scope,pageId:"123456"},{...scope,boost:true},{...scope,expiresAt:400000}]){
    const json=JSON.stringify(bad);
    assert.equal(verifyChatPhotoApproval(json,signature(json),pub,1000),null);
  }
});
test("rejects unverified sale copy and never treats recycled-fiber claims as discounts",async()=>{
  assert.equal(await verifyApprovedOffer("Made with 100% recycled fiber.",undefined),true);
  assert.equal(await verifyApprovedOffer("Save 10% with CHRISTMAS-SALE at checkout.",undefined),false);
  assert.equal(await verifyApprovedOffer("Take 20% off with CHRISTMAS-SALE.",sale),false);
  assert.equal(await verifyApprovedOffer("Take 10% off with CHRISTMAS-SALE.",sale,async()=>new Response("{}",{status:422})),false);
  let checked=0;
  assert.equal(await verifyApprovedOffer("Take 10% off with CHRISTMAS-SALE. Made with 100% recycled fiber.",sale,async (url,init)=>{
    assert.equal(url,"https://edtlenterprise.com/api/orders/discount-preview");
    assert.deepEqual(JSON.parse(String(init?.body)),{code:"CHRISTMAS-SALE",quantities:{hardwound:1}});
    checked++;
    return Response.json({code:"CHRISTMAS-SALE",subtotalCents:2899,discountCents:290});
  }),true);
  assert.equal(checked,1);
});
