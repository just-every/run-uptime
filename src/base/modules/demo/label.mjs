import { allow, sha256 } from '../operator-auth/csp.mjs';
import { NAVIGATION_SCRIPT, NAVIGATION_STYLE } from './navigation.mjs';

const escape = value => String(value).replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);

// CSS leaves React's text alone during hydration. The title observer handles
// client-side route changes, whose head manager writes a fresh title. The script
// is one constant text (so one constant CSP hash); the suffix reaches it as data
// on the label's style element, never as code.
const SCRIPT = "(()=>{const suffix=document.querySelector('style[data-rer-label]').dataset.rerLabel,update=()=>{const base=document.title.replace(/\\s*(?:Demo|Dev)$/,''),title=(base?base+' ':'')+suffix;if(document.title!==title)document.title=title};update();new MutationObserver(update).observe(document.head,{childList:true,subtree:true,characterData:true})})()";

// A page left open on a local copy says when that copy has stopped, since the
// address itself can no longer answer. Any answer, whatever its status, means it
// runs; asking does not count as use (cli/server-proxy.mjs). The page and what
// was typed on it stay, and the note goes once the copy answers again.
export const RUNNING_PATH = '/__dev/running';
const RUNNING_SCRIPT = `;(()=>{let note,missed=0,asking=false;const text='This copy has stopped, so nothing on this page can be saved right now. It runs on one computer and ends when that computer restarts, when someone stops it, or after a long time without use; its scheduled work stops with it. What was saved before is kept. The person who runs it goes on with the same data by running rer dev in its folder. Leave this page open to keep what you typed.',show=()=>{if(note)return;note=document.createElement('p');note.setAttribute('role','alert');note.dataset.rerStopped='';Object.assign(note.style,{position:'fixed',left:'0',right:'0',bottom:'0',margin:'0',padding:'16px 24px',zIndex:'2147483647',font:'16px/1.5 system-ui,sans-serif',color:'#fff',background:'#7a1d12'});note.textContent=text;document.body.append(note)},ask=async()=>{if(asking||document.visibilityState==='hidden')return;asking=true;try{await fetch('${RUNNING_PATH}',{cache:'no-store'});missed=0;note?.remove();note=undefined}catch{if(++missed>1)show();else setTimeout(ask,2000)}finally{asking=false}};setInterval(ask,15000);document.addEventListener('visibilitychange',ask)})()`;

export async function decorateLabel(response, mode, exit = import.meta.rerDemo) {
  if (!response.body || !response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) return response;
  const suffix = mode === 'Demo' ? 'Demo' : 'Dev';
  const style = `[data-rer-name]::after{content:" ${suffix}"}${suffix === 'Demo' && exit ? NAVIGATION_STYLE : ''}`;
  const script = SCRIPT + ';' + (suffix === 'Demo' && exit ? NAVIGATION_SCRIPT : '') + (suffix === 'Dev' ? RUNNING_SCRIPT : '');
  const html = await response.text();
  if (html.includes('data-rer-label=')) return new Response(html, response);
  const headers = new Headers(response.headers);
  let policy = headers.get('content-security-policy');
  if (policy) {
    policy = allow(policy, 'style-src', await sha256(style));
    policy = allow(policy, 'script-src', await sha256(script));
    if (suffix === 'Dev' && !/(?:^|;)\s*connect-src[^;]*'self'/i.test(policy)) policy = allow(policy, 'connect-src', "'self'");
    headers.set('content-security-policy', policy);
  }
  headers.delete('content-length');
  headers.delete('etag');
  const metadata = suffix === 'Demo' && exit ? ` data-rer-product="${escape(exit.name)}" data-rer-run="${escape(exit.url)}"` : '';
  const addition = `<style data-rer-label="${suffix}"${metadata}>${style}</style><script>${script}</script>`;
  const titled = html.replace(/(<title\b[^>]*>)([\s\S]*?)(<\/title>)/i, (_, open, title, close) => {
    const base = title.replace(/\s*(?:Demo|Dev)$/, '');
    return `${open}${base ? `${base} ` : ''}${suffix}${close}`;
  });
  const body = /<\/head\s*>/i.test(titled) ? titled.replace(/<\/head\s*>/i, () => `${addition}</head>`) : addition + titled;
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
