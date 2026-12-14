import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair,SignJWT,exportJWK,createLocalJWKSet} from 'jose';
import {verifyGoogleIdentity,createAuthentication} from '../server/auth.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const pair=await generateKeyPair('RS256'),jwk=await exportJWK(pair.publicKey),keys=createLocalJWKSet({keys:[{...jwk,kid:'test-google-key',alg:'RS256'}]}),clientId='test-client.apps.googleusercontent.com';
async function signed(claims={}){return new SignJWT({sub:'google-user-1',email:'trader@example.com',email_verified:true,...claims}).setProtectedHeader({alg:'RS256',kid:'test-google-key'}).setIssuer('https://accounts.google.com').setAudience(clientId).setIssuedAt().setExpirationTime('5m').sign(pair.privateKey);}
test('Google identity verifies a real RSA signature, audience, issuer and token age',async()=>{
 const token=await signed();assert.equal((await verifyGoogleIdentity(token,{keys,clientId})).sub,'google-user-1');
 await assert.rejects(verifyGoogleIdentity(token,{keys,clientId:'other-client'}));
 const badIssuer=await new SignJWT({sub:'x'}).setProtectedHeader({alg:'RS256',kid:'test-google-key'}).setIssuer('https://attacker.example').setAudience(clientId).setIssuedAt().setExpirationTime('5m').sign(pair.privateKey);await assert.rejects(verifyGoogleIdentity(badIssuer,{keys,clientId}));
 const expired=await new SignJWT({sub:'x'}).setProtectedHeader({alg:'RS256',kid:'test-google-key'}).setIssuer('https://accounts.google.com').setAudience(clientId).setIssuedAt(Math.floor(Date.now()/1000)-1200).setExpirationTime('5m').sign(pair.privateKey);await assert.rejects(verifyGoogleIdentity(expired,{keys,clientId}));
 const wrongPair=await generateKeyPair('RS256'),forged=await new SignJWT({sub:'x'}).setProtectedHeader({alg:'RS256',kid:'test-google-key'}).setIssuer('https://accounts.google.com').setAudience(clientId).setIssuedAt().setExpirationTime('5m').sign(wrongPair.privateKey);await assert.rejects(verifyGoogleIdentity(forged,{keys,clientId}));
});
test('Google code callback binds state, nonce and PKCE, prevents replay and blocked re-registration',async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'orderbook-google-'));let identityNonce='',wrongNonce=false,exchanges=0,port,verifier;
 const auth=createAuthentication(directory,{origin:'http://127.0.0.1:5198',env:{GOOGLE_CLIENT_ID:clientId,GOOGLE_CLIENT_SECRET:'test-fixture-secret'},verifyGoogleToken:token=>verifyGoogleIdentity(token,{keys,clientId}),fetchImpl:async(url,options)=>{
  if(url==='https://oauth2.googleapis.com/token'){exchanges++;assert.equal(options.body.get('redirect_uri'),'http://127.0.0.1:5198/auth/google/callback');verifier=options.body.get('code_verifier');return Response.json({id_token:await signed({nonce:wrongNonce?'wrong':identityNonce}),access_token:'fixture-access'});}assert.equal(url,'https://openidconnect.googleapis.com/v1/userinfo');return Response.json({sub:'google-user-1',email:'trader@example.com',email_verified:true,name:'Trader'});
 }});await auth.ready;
 const server=http.createServer(async(req,res)=>{await auth.handle(req,res,new URL(req.url,'http://127.0.0.1'));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;
 const request=(route,headers={})=>fetch('http://127.0.0.1:'+port+route,{redirect:'manual',headers});
 async function begin(){const start=await request('/auth/google/start'),url=new URL(start.headers.get('location'));identityNonce=url.searchParams.get('nonce');assert.equal(url.searchParams.get('code_challenge_method'),'S256');return {state:url.searchParams.get('state'),challenge:url.searchParams.get('code_challenge'),cookie:start.headers.get('set-cookie').split(';')[0]};}
 try{
  const start=await begin(),callback='/auth/google/callback?code=fixture&state='+start.state;
  const result=await request(callback,{cookie:start.cookie});assert.equal(result.headers.get('location'),'/');assert.match(result.headers.get('set-cookie'),/orderbook_session=/);const {createHash}=await import('node:crypto');assert.equal(createHash('sha256').update(verifier).digest('base64url'),start.challenge);assert.equal(auth.accounts.users().length,1);assert.equal(auth.accounts.users()[0].role,'user');
  const replay=await request(callback,{cookie:start.cookie});assert.match(replay.headers.get('location'),/expired|verified/);assert.equal(exchanges,1);
  const noBinding=await begin();await request('/auth/google/callback?code=fixture&state='+noBinding.state);assert.equal(exchanges,1);
  wrongNonce=true;const mismatch=await begin();const rejected=await request('/auth/google/callback?code=fixture&state='+mismatch.state,{cookie:mismatch.cookie});assert.match(rejected.headers.get('location'),/verification/);wrongNonce=false;
  const user=auth.accounts.users()[0];auth.accounts.deleteUser('test-admin',user.id,{blockGoogle:true});const banned=await begin();const blocked=await request('/auth/google/callback?code=fixture&state='+banned.state,{cookie:banned.cookie});assert.match(blocked.headers.get('location'),/blocked/);assert.equal(auth.accounts.users().length,0);
 }finally{await new Promise(resolve=>server.close(resolve));auth.close();await rm(directory,{recursive:true,force:true});}
});
