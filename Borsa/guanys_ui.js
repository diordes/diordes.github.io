
(function(){
const C=window.GuanysCalc;
let prices=null;
let priceError='';
let chart=null;
let state=C.loadState();

function el(id){return document.getElementById(id);}
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');}
function n(v){const x=parseFloat(String(v==null?'':v).replace(',','.'));return Number.isFinite(x)?x:null;}
function fmtEur(v){if(v==null||!Number.isFinite(v))return '—';return v.toLocaleString('ca-ES',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';}
function fmtPct(v){if(v==null||!Number.isFinite(v))return '—';return (v>0?'+':'')+v.toLocaleString('ca-ES',{minimumFractionDigits:2,maximumFractionDigits:2})+' %';}
function fmtDate(d){if(!d||!/^\d{4}-\d{2}-\d{2}/.test(d))return '—';return d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);}
function madrid(iso){
  if(!iso)return '—';
  const d=new Date(/[Zz]|[+-]\d\d:?\d\d$/.test(iso)?iso:iso+'Z');
  if(isNaN(d))return iso;
  return d.toLocaleString('ca-ES',{timeZone:'Europe/Madrid',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
}
function today(){return new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Madrid'});}
function uid(){return 'g'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}

async function loadPrices(){
  priceError='';
  try{
    const r=await fetch('data/precis_guanys.json?t='+Date.now());
    if(!r.ok)throw new Error('HTTP '+r.status);
    const j=await r.json();
    if(!j||typeof j!=='object'||!j.tickers)throw new Error('format incorrecte');
    prices=j;
  }catch(e){
    prices=null;
    priceError='No s\'han pogut carregar els preus públics ('+e.message+'). Pots introduir preus manuals.';
  }
}

function typeLabel(t){
  return {aportacio:'Aportació',retirada:'Retirada',compra:'Compra',venda:'Venda',dividend:'Dividend',canvi:'Canvi de divisa'}[t]||t;
}

function renderSetup(){
  const box=el('guanysSetup');
  if(state.configured){box.style.display='none';return;}
  box.style.display='block';
  box.innerHTML='<h3>Foto inicial de l\'1/01/2027</h3>'+
    '<p class="guanys-note">Les posicions i els imports es desen només en aquest navegador. No es publiquen. Introdueix la foto d\'IB o importa una còpia.</p>'+
    '<div id="guanysInitRows"></div>'+
    '<button type="button" class="etf-btn" id="guanysAddInit">+ Afegir posició</button>'+
    '<div class="guanys-grid">'+
    '<label>Efectiu EUR<input id="iniEUR" type="number" step="0.01" value="'+(state.cash.EUR||0)+'"></label>'+
    '<label>Efectiu USD<input id="iniUSD" type="number" step="0.01" value="'+(state.cash.USD||0)+'"></label>'+
    '<label>Efectiu CAD<input id="iniCAD" type="number" step="0.01" value="'+(state.cash.CAD||0)+'"></label>'+
    '</div>'+
    '<button type="button" class="etf-btn primary" id="guanysSaveInit">Desar la foto inicial</button>';
  const rows=el('guanysInitRows');
  const list=state.positions.length?state.positions:[{ticker:'',yahoo:'',shares:'',avgPrice:'',currency:'EUR'}];
  rows.innerHTML=list.map((p,i)=>initRow(p,i)).join('');
  el('guanysAddInit').onclick=()=>{rows.insertAdjacentHTML('beforeend', initRow({currency:'EUR'}, rows.children.length));};
  el('guanysSaveInit').onclick=saveInit;
}
function initRow(p,i){
  return '<div class="guanys-row" data-init="'+i+'">'+
    '<input placeholder="Ticker" data-f="ticker" value="'+esc(p.ticker||'')+'">'+
    '<input placeholder="Yahoo" data-f="yahoo" value="'+esc(p.yahoo||'')+'">'+
    '<input placeholder="Títols" data-f="shares" type="number" step="any" value="'+esc(p.shares??'')+'">'+
    '<input placeholder="Preu mitjà" data-f="avgPrice" type="number" step="any" value="'+esc(p.avgPrice??'')+'">'+
    '<select data-f="currency"><option'+(p.currency==='EUR'?' selected':'')+'>EUR</option><option'+(p.currency==='USD'?' selected':'')+'>USD</option><option'+(p.currency==='CAD'?' selected':'')+'>CAD</option></select>'+
    '</div>';
}
function saveInit(){
  const positions=[];
  document.querySelectorAll('#guanysInitRows .guanys-row').forEach(row=>{
    const g=f=>row.querySelector('[data-f="'+f+'"]').value;
    const ticker=g('ticker').trim().toUpperCase();
    const shares=n(g('shares'));
    if(!ticker||!(shares>0))return;
    positions.push({id:uid(),ticker,yahoo:(g('yahoo')||'').trim().toUpperCase(),shares,avgPrice:n(g('avgPrice'))||0,currency:g('currency'),costDate:'2026-12-31'});
  });
  state.positions=positions;
  state.cash={EUR:n(el('iniEUR').value)||0,USD:n(el('iniUSD').value)||0,CAD:n(el('iniCAD').value)||0};
  state.configured=true;
  C.saveState(state);
  renderAll();
}

function renderForm(){
  const t=el('guanysType').value;
  const common='<label>Data<input id="evDate" type="date" value="'+today()+'"></label>';
  let extra='';
  if(t==='aportacio'||t==='retirada'){
    extra='<label>Import<input id="evAmount" type="number" step="any"></label><label>Divisa<select id="evCcy"><option>EUR</option><option>USD</option><option>CAD</option></select></label>';
  }else if(t==='compra'||t==='venda'){
    extra='<label>Ticker<input id="evTicker" placeholder="QDVF"></label><label>Yahoo (opcional)<input id="evYahoo" placeholder="QDVF.DE"></label><label>Títols<input id="evShares" type="number" step="any"></label><label>Preu<input id="evPrice" type="number" step="any"></label><label>Comissió<input id="evFee" type="number" step="any" value="0"></label><label>Divisa<select id="evCcy"><option>EUR</option><option>USD</option><option>CAD</option></select></label>';
  }else if(t==='dividend'){
    extra='<label>Ticker<input id="evTicker"></label><label>Import net<input id="evAmount" type="number" step="any"></label><label>Retenció/comissió<input id="evFee" type="number" step="any" value="0"></label><label>Divisa<select id="evCcy"><option>EUR</option><option>USD</option><option>CAD</option></select></label>';
  }else{
    extra='<label>De<select id="evFrom"><option>USD</option><option>EUR</option><option>CAD</option></select></label><label>Import que surt<input id="evFromAmt" type="number" step="any"></label><label>A<select id="evTo"><option>CAD</option><option>EUR</option><option>USD</option></select></label><label>Import que entra<input id="evToAmt" type="number" step="any"></label><label>Comissió (divisa d\'origen)<input id="evFee" type="number" step="any" value="0"></label>';
  }
  el('guanysFields').innerHTML=common+extra;
}

function saveEvent(){
  const t=el('guanysType').value;
  const date=el('evDate').value;
  if(!date){alert('Posa la data');return;}
  const ev={id:el('guanysEditId').value||uid(),type:t,date};
  if(t==='aportacio'||t==='retirada'){
    ev.amount=n(el('evAmount').value); ev.currency=el('evCcy').value;
    if(!(ev.amount>0)){alert('Posa l\'import');return;}
  }else if(t==='compra'||t==='venda'){
    ev.ticker=el('evTicker').value.trim().toUpperCase();
    ev.yahoo=el('evYahoo').value.trim().toUpperCase();
    ev.shares=n(el('evShares').value); ev.price=n(el('evPrice').value); ev.fee=n(el('evFee').value)||0; ev.currency=el('evCcy').value;
    if(!ev.ticker||!(ev.shares>0)||!(ev.price>0)){alert('Revisa ticker, títols i preu');return;}
  }else if(t==='dividend'){
    ev.ticker=el('evTicker').value.trim().toUpperCase();
    ev.amount=n(el('evAmount').value); ev.fee=n(el('evFee').value)||0; ev.currency=el('evCcy').value;
    if(!(ev.amount>0)){alert('Posa l\'import');return;}
  }else{
    ev.fromCurrency=el('evFrom').value; ev.toCurrency=el('evTo').value;
    ev.amountFrom=n(el('evFromAmt').value); ev.amountTo=n(el('evToAmt').value); ev.fee=n(el('evFee').value)||0;
    if(!(ev.amountFrom>0)||!(ev.amountTo>0)||ev.fromCurrency===ev.toCurrency){alert('Revisa el canvi de divisa');return;}
  }
  const i=state.events.findIndex(e=>e.id===ev.id);
  if(i>=0)state.events[i]=ev; else state.events.push(ev);
  el('guanysEditId').value='';
  C.saveState(state);
  renderAll();
}

function editEvent(id){
  const ev=state.events.find(e=>e.id===id); if(!ev)return;
  el('guanysType').value=ev.type;
  renderForm();
  el('guanysEditId').value=ev.id;
  el('evDate').value=ev.date;
  if(ev.type==='aportacio'||ev.type==='retirada'){el('evAmount').value=ev.amount;el('evCcy').value=ev.currency;}
  if(ev.type==='compra'||ev.type==='venda'){el('evTicker').value=ev.ticker;el('evYahoo').value=ev.yahoo||'';el('evShares').value=ev.shares;el('evPrice').value=ev.price;el('evFee').value=ev.fee||0;el('evCcy').value=ev.currency;}
  if(ev.type==='dividend'){el('evTicker').value=ev.ticker||'';el('evAmount').value=ev.amount;el('evFee').value=ev.fee||0;el('evCcy').value=ev.currency;}
  if(ev.type==='canvi'){el('evFrom').value=ev.fromCurrency;el('evTo').value=ev.toCurrency;el('evFromAmt').value=ev.amountFrom;el('evToAmt').value=ev.amountTo;el('evFee').value=ev.fee||0;}
}
function delEvent(id){
  if(!confirm('Vols esborrar aquest moviment?'))return;
  state.events=state.events.filter(e=>e.id!==id);
  C.saveState(state);
  renderAll();
}
window.guanysEditEvent=editEvent;
window.guanysDelEvent=delEvent;

function exportBackup(){
  const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download='guanys-copia-'+today()+'.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function importBackup(file){
  const rd=new FileReader();
  rd.onload=()=>{
    try{
      const j=JSON.parse(rd.result);
      if(!j||typeof j!=='object'||!Array.isArray(j.positions))throw new Error('format');
      state=Object.assign(C.emptyState(), j);
      state.configured=true;
      C.saveState(state);
      renderAll();
    }catch(e){alert('No s\'ha pogut importar la còpia');}
  };
  rd.readAsText(file);
}

function renderAll(){
  state=C.loadState();
  renderSetup();
  const status=el('guanysStatus');
  const bits=[];
  if(priceError)bits.push(priceError);
  if(prices){
    bits.push('Preus públics actualitzats: '+madrid(prices.generatedAt)+' (hora de Madrid).');
    if(prices.errors&&prices.errors.length)bits.push(prices.errors.join(' · '));
  }
  status.textContent=bits.join(' ');

  const body=el('guanysLive');
  if(!state.configured){body.style.display='none';return;}
  body.style.display='block';
  if(!prices && !Object.keys(state.manualPrices||{}).length){
    el('guanysSummary').innerHTML='<p class="guanys-note">Sense preus. Carrega el fitxer de preus o afegeix preus manuals.</p>';
  }
  const r=C.compute(state, prices||{tickers:{},fx:{}});
  const gainCls=r.gain>=0?'pos':'neg';
  el('guanysSummary').innerHTML=
    card('Valor actual', fmtEur(r.current.total))+
    card('Valor inicial 01/01/2027', fmtEur(r.initial.total))+
    card('Guany des de l\'inici', '<span class="'+gainCls+'">'+fmtEur(r.gain)+'</span>')+
    card('TWR', fmtPct(r.twr))+
    card('XIRR', r.days<1?'—':fmtPct(r.xirrPct))+
    card('Mateixos diners en SPY', fmtEur(r.spyNow))+
    card('Aportacions netes', fmtEur(r.contrib-r.withdraw));
  el('guanysAsOf').textContent='Valoració amb l\'últim tancament disponible fins al '+fmtDate(r.asOf)+'. L\'inici usa el tancament del 31/12/2026 (o l\'últim anterior).';

  const blocks=r.current.by;
  el('guanysBlocks').innerHTML=
    '<div><b>Estratègia ETF</b><br>'+fmtEur(blocks.etf)+'</div>'+
    '<div><b>Altres</b><br>'+fmtEur(blocks.altres)+'</div>'+
    '<div><b>Efectiu</b><br>'+fmtEur(blocks.efectiu)+'</div>';

  el('guanysPosBody').innerHTML=r.positions.length?r.positions.map(p=>'<tr><td>'+esc(p.ticker)+'</td><td>'+fmtN(p.shares)+'</td><td>'+fmtN(p.avg,3)+' '+esc(p.currency)+'</td><td>'+fmtN(p.price,3)+'</td><td>'+fmtDate(p.priceDate)+'</td><td>'+fmtEur(p.valueEur)+'</td><td>'+fmtEur(p.unreal)+'</td><td>'+fmtEur(p.priceEffect)+'</td><td>'+fmtEur(p.fxEffect)+'</td></tr>').join(''):'<tr><td colspan="9">Sense posicions</td></tr>';

  el('guanysTax').innerHTML='Guanys realitzats FIFO: <b>'+fmtEur(r.realizedEur)+'</b> · Dividends: <b>'+fmtEur(r.divEur)+'</b> · Base estimada: <b>'+fmtEur(r.taxBase)+'</b> · IRPF estimat: <b>'+fmtEur(r.tax)+'</b>'+
    '<div class="guanys-note">Estimació amb els trams 19/21/23/27/30 %. No inclou la regla dels dos mesos ni altres rendes. Els lots inicials sense data de compra usen el canvi del 31/12/2026.</div>';

  const evs=state.events.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  el('guanysEvBody').innerHTML=evs.length?evs.map(e=>'<tr><td>'+fmtDate(e.date)+'</td><td>'+typeLabel(e.type)+'</td><td>'+esc(desc(e))+'</td><td><button type="button" class="pf-btn" onclick="guanysEditEvent(\''+e.id+'\')">Editar</button> <button type="button" class="pf-btn" onclick="guanysDelEvent(\''+e.id+'\')">Esborrar</button></td></tr>').join(''):'<tr><td colspan="4">Encara no hi ha moviments</td></tr>';

  el('guanysWarn').textContent=(r.warnings||[]).join(' ');
  drawChart(r);
  renderManual();
}
function fmtN(v){if(v==null||!Number.isFinite(v))return '—';return v.toLocaleString('ca-ES',{maximumFractionDigits:4});}
function card(l,v){return '<div class="m-card"><div class="m-label">'+l+'</div><div class="m-val">'+v+'</div></div>';}
function desc(e){
  if(e.type==='aportacio'||e.type==='retirada')return fmtN(e.amount)+' '+e.currency;
  if(e.type==='compra'||e.type==='venda')return e.ticker+' · '+fmtN(e.shares)+' × '+fmtN(e.price)+' '+e.currency+(e.fee?' · com. '+fmtN(e.fee):'');
  if(e.type==='dividend')return (e.ticker||'')+' · '+fmtN(e.amount)+' '+e.currency;
  if(e.type==='canvi')return fmtN(e.amountFrom)+' '+e.fromCurrency+' → '+fmtN(e.amountTo)+' '+e.toCurrency;
  return '';
}
function drawChart(r){
  const canvas=el('guanysChart');
  if(!canvas)return;
  if(chart){chart.destroy();chart=null;}
  if(typeof Chart==='undefined'){
    el('guanysChartMsg').textContent='No s\'ha pogut carregar la llibreria del gràfic.';
    return;
  }
  el('guanysChartMsg').textContent='';
  const labels=r.dates.map(fmtDate);
  chart=new Chart(canvas.getContext('2d'),{
    type:'line',
    data:{labels,datasets:[
      {label:'Valor cartera',data:r.values,borderColor:'#6c8cff',tension:.2,pointRadius:2},
      {label:'Capital aportat',data:r.contribSeries,borderColor:'#9ba0b0',borderDash:[5,4],tension:.2,pointRadius:0},
      {label:'SPY (mateixos fluxos)',data:r.spy,borderColor:'#f59e0b',tension:.2,pointRadius:2}
    ]},
    options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{color:getComputedStyle(document.documentElement).getPropertyValue('--tx').trim()||'#e8eaf0'}}}}
  });
}
function renderManual(){
  const known=prices&&prices.tickers?Object.keys(prices.tickers):[];
  el('guanysKnown').textContent=known.length?('Tickers amb preu públic: '+known.join(', ')):'Cap ticker públic carregat.';
  const mp=state.manualPrices||{};
  el('guanysManualList').innerHTML=Object.keys(mp).map(k=>'<div>'+esc(k)+': '+esc(mp[k].price)+' '+esc(mp[k].currency||'')+' <button type="button" class="pf-btn" data-del="'+esc(k)+'">Esborrar</button></div>').join('')||'Cap preu manual.';
  el('guanysManualList').querySelectorAll('button').forEach(b=>b.onclick=()=>{delete state.manualPrices[b.dataset.del];C.saveState(state);renderAll();});
}
function saveManual(){
  const t=el('manTicker').value.trim().toUpperCase();
  const p=n(el('manPrice').value);
  const c=el('manCcy').value;
  if(!t||!(p>=0)){alert('Posa ticker i preu');return;}
  state.manualPrices[t]={price:p,currency:c,date:today()};
  if(!state.extraTickers.includes(t))state.extraTickers.push(t);
  C.saveState(state);
  renderAll();
}

async function loadGuanysData(){
  await loadPrices();
  renderAll();
}
window.loadGuanysData=loadGuanysData;

function bind(){
  if(!el('guanysType'))return;
  el('guanysType').onchange=renderForm;
  el('guanysSaveEv').onclick=saveEvent;
  el('guanysExport').onclick=exportBackup;
  el('guanysImportBtn').onclick=()=>el('guanysImport').click();
  el('guanysImport').onchange=e=>{if(e.target.files[0])importBackup(e.target.files[0]);e.target.value='';};
  el('guanysEditInit').onclick=()=>{state.configured=false;C.saveState(state);renderAll();};
  el('guanysSaveManual').onclick=saveManual;
  renderForm();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind); else bind();
})();
