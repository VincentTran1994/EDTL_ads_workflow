import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { verifyDraftApproval, approvalDomain, publicApprovalDomain, pageId } from "./chat-draft-approval.ts";

test("draft approval and public approval cannot be interchanged", () => {
 const {privateKey,publicKey}=generateKeyPairSync("ed25519");
 const key=publicKey.export({type:"spki", format:"der"}).toString("base64url");
 const now=1770000000000;
 const payload={version:1,kind:"photo",id:"draft-id",digest:"c".repeat(64),pageId,nonce:"c".repeat(32),expiresAt:now+60000};
 const body=JSON.stringify(payload);
 const sig=(purpose:string,value=body)=>sign(null,Buffer.from(purpose+value),privateKey).toString("base64url");
 assert.deepEqual(verifyDraftApproval(body,sig(publicApprovalDomain),key,"photo",now,"public"),payload);
 assert.equal(verifyDraftApproval(body,sig(approvalDomain),key,"photo",now,"public"),null);
 assert.equal(verifyDraftApproval(body,sig(publicApprovalDomain),key,"photo",now),null);
 assert.equal(verifyDraftApproval(body,sig(publicApprovalDomain),key,"reel",now,"public"),null);
 assert.equal(verifyDraftApproval(body,sig(publicApprovalDomain),key,"photo",payload.expiresAt,"public"),null);
 assert.equal(verifyDraftApproval(body.replace(payload.digest,"d".repeat(64)),sig(publicApprovalDomain),key,"photo",now,"public"),null);
 const wrongPage=JSON.stringify({...payload,pageId:"123456"});
 assert.equal(verifyDraftApproval(wrongPage,sig(publicApprovalDomain,wrongPage),key,"photo",now,"public"),null);
});
