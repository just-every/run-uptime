import {patch,firstMount} from './dom-patch.js';
import {metricsSection} from './metrics.js';
import {businessImportSettings} from './business-import-settings.js';
// Settings › Integrations: the way to the owner's agent keys and the Agents page (both served by the agent door), read-only
// metrics keys for Prometheus or another metrics reader (public/metrics.js), and Business imports, shown only on an installation linked to Business (public/business-import-settings.js).
export function renderIntegrations({area,data,api}){
 if(data.access?.role!=='owner'){patch(area,'<div class="settings-area"><section class="ui-card set-card"><h2>Integrations</h2><p>The owner manages metrics keys and Business imports. Ask them to connect or change an integration.</p></section></div>');return}
 patch(area,'<div class="settings-area"><section class="ui-card set-card" id="agent-access" aria-labelledby="agent-access-heading"><div class="card-head"><h2 id="agent-access-heading">Agents</h2></div><p>Let an agent you run, such as Claude Code or Codex, read your monitors or change them. Stop it when you like.</p><div class="btn-row"><a class="ui-link" href="/agents/keys">Make or stop an agent key</a><a class="ui-link" href="/agents">What agents did and may do</a></div></section><section class="ui-card set-card" id="metrics-tools" data-owned="metrics" aria-labelledby="metrics-heading"></section><section class="ui-card set-card" id="business-import-settings" data-owned="business-import" aria-labelledby="business-import-heading" hidden></section></div>');
 const metrics=area.querySelector('#metrics-tools');
 if(firstMount(metrics))metricsSection(metrics,api);
 businessImportSettings(area.querySelector('#business-import-settings'),api);
}
