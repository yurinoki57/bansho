// 隔離component probe専用。製品の公開準備ガードを設定だけで回避する能力は追加しない。
// 本番WorkerのDI/UseCase/HTTP Adapterを使い、未接続のOP確認UIだけをJSONで置き換える。
export function logoutProbeSource(root) {
  const source = (path) => JSON.stringify(root + "/backend/src/" + path);
  return `
import original from ${source("index.ts")};
import {createGeneralLogout} from ${source("di/general-logout.ts")};
import {prepareRpLogout} from ${source("adapter/inbound/http/oidc/logout-requests.ts")};
import {checkRpLogout} from ${source("adapter/inbound/http/oidc/logout-status.ts")};
import {completeRpLogout} from ${source("adapter/inbound/http/oidc/logout-complete.ts")};
import {postGeneralLogout} from ${source("adapter/inbound/http/user-logout/post.ts")};
import {checkGeneralLogout} from ${source("adapter/inbound/http/user-logout/status.ts")};
import {cancelGeneralLogout} from ${source("adapter/inbound/http/user-logout/cancel.ts")};
import {readLogoutRequest} from ${source("adapter/inbound/http/oidc/logout-request.ts")};
import {readCookie} from ${source("adapter/inbound/http/cookies.ts")};
export default {async fetch(request,env,context){
 const url=new URL(request.url);
 if(url.origin!==env.PUBLIC_ORIGIN){return new Response(null,{status:403});}
 if(url.pathname==="/__logout_component_probe" && request.method==="GET"){return new Response("<!doctype html><html><body><h1>隔離OP APIドライバー</h1></body></html>",{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});}
 const paths=["/oidc/logout","/oidc/logout/requests","/oidc/logout/status","/oidc/logout/complete","/api/user/logout","/api/user/logout/status","/api/user/logout/cancel"];
 if(paths.indexOf(url.pathname)<0){return original.fetch(request,env,context);}
 const op=createGeneralLogout(env.DB,env);
 switch(url.pathname){
  case "/oidc/logout/requests":return prepareRpLogout(request,op.prepareRp);
  case "/oidc/logout/status":return checkRpLogout(request,op.checkRp);
  case "/oidc/logout/complete":return completeRpLogout(request,op.completeRp);
  case "/api/user/logout":return postGeneralLogout(request,env.PUBLIC_ORIGIN,op.end);
  case "/api/user/logout/status":return checkGeneralLogout(request,env.PUBLIC_ORIGIN,op.check);
  case "/api/user/logout/cancel":return cancelGeneralLogout(request,env.PUBLIC_ORIGIN,op.cancel);
 }
 const parsed=await readLogoutRequest(request);
 if(parsed.kind!=="parsed"){return parsed.response;}
 const browserProofs={};
 for(const field of (request.headers.get("Cookie")||"").split(";")){
  const name=field.trim().split("=",1)[0];
  if(name.startsWith("__Host-bansho_user_logout_")){browserProofs[name.slice("__Host-bansho_user_logout_".length)]=readCookie(request.headers.get("Cookie"),name);}
 }
 const result=await op.prepare.execute({requestOrigin:url.origin,sessionToken:readCookie(request.headers.get("Cookie"),"__Host-bansho_user_session"),parameters:parsed.parameters,browserProofs});
 if(result.kind!=="prepared"){return Response.json({kind:result.kind},{status:result.kind==="target-changed"?409:result.kind==="unavailable"?503:400});}
 return Response.json({operationId:result.operationId,csrfToken:result.csrfToken,state:result.state},{headers:{"Cache-Control":"no-store","Set-Cookie":"__Host-bansho_user_logout_"+result.operationId+"="+result.browserProof+"; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400"}});
}};
`;
}
