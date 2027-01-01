/* Guanys reals: cartera IB. Les dades personals només viuen a localStorage. */
(function(){
const KEY='borsa_guanys_ib_v1';
const START='2027-01-01';
const PX_CUTOFF='2026-12-31';
const ETF_SET=new Set(['QDVF','QDVF.DE','IUES','IUES.DE','XDWH','XDWH.DE','XDWS','XDWS.DE','EQQB','EQQB.DE','QDVE','QDVE.DE','8PSG','8PSG.DE','XDWU','XDWU.DE','SMH','VVSM.DE']);

function emptyState(){
  return {version:1,startDate:START,configured:false,positions:[],cash:{EUR:0,USD:0,CAD:0},events:[],manualPrices:{},extraTickers:[]};
}
function loadState(){
  try{
    const s=JSON.parse(localStorage.getItem(KEY)||'null');
    if(!s||typeof s!=='object')return emptyState();
    s.positions=Array.isArray(s.positions)?s.positions:[];
    s.events=Array.isArray(s.events)?s.events:[];
    s.cash=s.cash&&typeof s.cash==='object'?s.cash:{EUR:0,USD:0,CAD:0};
    s.manualPrices=s.manualPrices&&typeof s.manualPrices==='object'?s.manualPrices:{};
    s.extraTickers=Array.isArray(s.extraTickers)?s.extraTickers:[];
    s.startDate=s.startDate||START;
    return s;
  }catch(e){return emptyState();}
}
function saveState(s){localStorage.setItem(KEY,JSON.stringify(s));}

function num(v){const n=typeof v==='number'?v:parseFloat(String(v).replace(',','.'));return Number.isFinite(n)?n:null;}
function uid(){return 'g'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);}
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');}
function fmtEur(n){if(n==null||!Number.isFinite(n))return '—';return n.toLocaleString('ca-ES',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';}
function fmtPct(n){if(n==null||!Number.isFinite(n))return '—';return (n>0?'+':'')+n.toLocaleString('ca-ES',{minimumFractionDigits:2,maximumFractionDigits:2})+' %';}
function fmtN(n,d){if(n==null||!Number.isFinite(n))return '—';return n.toLocaleString('ca-ES',{minimumFractionDigits:d,maximumFractionDigits:d});}
function fmtDate(d){if(!d||!/^\d{4}-\d{2}-\d{2}/.test(d))return d||'—';return d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4);}
function madridStamp(iso){
  if(!iso)return '—';
  const d=new Date(/[Zz]|[+-]\d\d:?\d\d$/.test(iso)?iso:iso+'Z');
  if(isNaN(d))return iso;
  return d.toLocaleString('ca-ES',{timeZone:'Europe/Madrid',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
}
function normTicker(t){return String(t||'').trim().toUpperCase();}
function groupOf(ticker, yahoo){
  const a=normTicker(ticker), b=normTicker(yahoo);
  if(ETF_SET.has(a)||ETF_SET.has(b))return 'etf';
  return 'altres';
}
function yahooOf(ticker, yahoo){
  if(yahoo)return normTicker(yahoo);
  const t=normTicker(ticker);
  const map={QDVF:'QDVF.DE',IUES:'QDVF.DE',XDWH:'XDWH.DE',XDWS:'XDWS.DE',EQQB:'EQQB.DE',QDVE:'QDVE.DE','8PSG':'8PSG.DE',XDWU:'XDWU.DE'};
  return map[t]||t;
}

function histLookup(hist, date){
  if(!hist||!hist.length)return null;
  let best=null;
  for(const row of hist){
    const d=row[0], c=row[1];
    if(d<=date && c!=null && Number.isFinite(c)) best={date:d,close:c};
    if(d>date) break;
  }
  return best;
}
function priceOn(prices, yahoo, date, manual){
  const y=normTicker(yahoo);
  const rec=prices&&prices.tickers?(prices.tickers[y]||prices.tickers[prices.aliases&&prices.aliases[y]]):null;
  const h=rec?(rec.history||[]):null;
  const hit=histLookup(h, date);
  if(hit)return {price:hit.close,date:hit.date,currency:rec.currency,source:'mercado'};
  const m=manual&& (manual[y]||manual[normTicker(yahoo)]);
  if(m&&num(m.price)!=null)return {price:num(m.price),date:m.date||date,currency:m.currency||'EUR',source:'manual'};
  return null;
}
function fxOn(prices, ccy, date){
  if(!ccy||ccy==='EUR')return {rate:1,date:date};
  const key=ccy==='USD'?'EURUSD':ccy==='CAD'?'EURCAD':null;
  if(!key)return null;
  const rec=prices&&prices.fx?prices.fx[key]:null;
  const hit=histLookup(rec&&rec.history, date);
  if(!hit||!hit.close)return null;
  return {rate:hit.close,date:hit.date};
}
function toEur(amount, ccy, date, prices){
  const fx=fxOn(prices, ccy, date);
  if(!fx)return null;
  return amount/fx.rate;
}

function cloneLots(positions){
  return positions.map(p=>({
    id:p.id||uid(),
    ticker:normTicker(p.ticker),
    yahoo:yahooOf(p.ticker,p.yahoo),
    shares:num(p.shares)||0,
    price:num(p.avgPrice!=null?p.avgPrice:p.price)||0,
    fee:num(p.fee)||0,
    currency:(p.currency||'EUR').toUpperCase(),
    date:p.costDate||p.date||PX_CUTOFF,
    group:p.group||groupOf(p.ticker,p.yahoo),
    opening:true
  })).filter(l=>l.shares>0);
}

function applyEvents(state){
  const lots=cloneLots(state.positions||[]);
  const cash={EUR:num(state.cash&&state.cash.EUR)||0,USD:num(state.cash&&state.cash.USD)||0,CAD:num(state.cash&&state.cash.CAD)||0};
  const realized=[];
  const dividends=[];
  const flows=[];
  const warnings=[];
  const events=(state.events||[]).slice().sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.id).localeCompare(String(b.id)));
  for(const ev of events){
    if(!ev||!ev.date||ev.date<START)continue;
    const ccy=(ev.currency||'EUR').toUpperCase();
    if(cash[ccy]==null)cash[ccy]=0;
    if(ev.type==='aportacio'){
      const a=num(ev.amount)||0;
      cash[ccy]+=a;
      flows.push({date:ev.date,amount:a,currency:ccy,kind:'aportacio'});
    }else if(ev.type==='retirada'){
      const a=num(ev.amount)||0;
      cash[ccy]-=a;
      flows.push({date:ev.date,amount:-a,currency:ccy,kind:'retirada'});
    }else if(ev.type==='compra'){
      const sh=num(ev.shares)||0, px=num(ev.price)||0, fee=num(ev.fee)||0;
      cash[ccy]-=sh*px+fee;
      lots.push({id:ev.id,ticker:normTicker(ev.ticker),yahoo:yahooOf(ev.ticker,ev.yahoo),shares:sh,price:px,fee:fee,currency:ccy,date:ev.date,group:ev.group||groupOf(ev.ticker,ev.yahoo),opening:false});
    }else if(ev.type==='venda'){
      const sh0=num(ev.shares)||0, px=num(ev.price)||0, fee=num(ev.fee)||0;
      let left=sh0;
      const tk=normTicker(ev.ticker);
      cash[ccy]+=sh0*px-fee;
      const mine=lots.filter(l=>l.ticker===tk&&l.shares>1e-12).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
      let costNative=0, costEur=0, sold=0, fxMissing=false;
      for(const lot of mine){
        if(left<=1e-12)break;
        const take=Math.min(lot.shares,left);
        const frac=lot.shares?take/lot.shares:0;
        const lotCost=take*lot.price + (lot.fee||0)*frac;
        lot.fee=(lot.fee||0)*(1-frac);
        lot.shares-=take;
        left-=take;
        sold+=take;
        costNative+=lotCost;
        const ce=toEur(lotCost, lot.currency, lot.date, window._guanysPrices);
        if(ce==null)fxMissing=true; else costEur+=ce;
      }
      if(left>1e-8)warnings.push('Venda de '+tk+' el '+fmtDate(ev.date)+': falten '+fmtN(left,4)+' títols a la cartera (FIFO).');
      const proceedsNative=sold*px - fee*(sh0?sold/sh0:1);
      const pe=toEur(proceedsNative, ccy, ev.date, window._guanysPrices);
      realized.push({date:ev.date,ticker:tk,shares:sold,proceedsEur:pe,costEur:fxMissing?null:costEur,gainEur:(pe==null||fxMissing)?null:pe-costEur,currency:ccy});
    }else if(ev.type==='dividend'){
      const a=num(ev.amount)||0, fee=num(ev.fee)||0;
      cash[ccy]+=a-fee;
      dividends.push({date:ev.date,ticker:normTicker(ev.ticker),amount:a-fee,currency:ccy});
    }else if(ev.type==='canvi'){
      const from=(ev.fromCurrency||'').toUpperCase();
      const to=(ev.toCurrency||'').toUpperCase();
      const af=num(ev.amountFrom)||0, at=num(ev.amountTo)||0, fee=num(ev.fee)||0;
      if(cash[from]==null)cash[from]=0;
      if(cash[to]==null)cash[to]=0;
      cash[from]-=af+fee;
      cash[to]+=at;
    }
  }
  return {lots:lots.filter(l=>l.shares>1e-10),cash,realized,dividends,flows,warnings};
}

function valueAt(book, prices, manual, date){
  let total=0;
  const by={etf:0,altres:0,efectiu:0};
  const pos=[];
  const missing=[];
  const grouped={};
  for(const lot of book.lots){
    const k=lot.ticker;
    if(!grouped[k])grouped[k]={ticker:lot.ticker,yahoo:lot.yahoo,currency:lot.currency,group:lot.group,shares:0,costNative:0,lots:[]};
    grouped[k].shares+=lot.shares;
    grouped[k].costNative+=lot.shares*lot.price+(lot.fee||0);
    grouped[k].lots.push(lot);
  }
  for(const g of Object.values(grouped)){
    const px=priceOn(prices,g.yahoo,date,manual)||priceOn(prices,g.ticker,date,manual);
    if(!px){missing.push(g.ticker);continue;}
    const native=g.shares*px.price;
    const eur=toEur(native, px.currency||g.currency, date, prices);
    if(eur==null){missing.push(g.ticker+' (divisa)');continue;}
    total+=eur;
    by[g.group==='etf'?'etf':'altres']+=eur;
    pos.push({...g,price:px.price,priceDate:px.date,priceCcy:px.currency||g.currency,valueNative:native,valueEur:eur});
  }
  for(const [ccy,amt] of Object.entries(book.cash)){
    if(!amt)continue;
    const eur=toEur(amt, ccy, date, prices);
    if(eur==null){missing.push('efectiu '+ccy);continue;}
    total+=eur;
    by.efectiu+=eur;
  }
  return {total,by,pos,missing};
}

function bookUntil(state, date){
  const evs=(state.events||[]).filter(e=>e.date<=date);
  return applyEvents({...state,events:evs});
}

function externalEur(flows, prices, date){
  let s=0;
  for(const f of flows){
    if(f.date!==date)continue;
    const e=toEur(f.amount,f.currency,f.date,prices);
    if(e!=null)s+=e;
  }
  return s;
}

function xirr(flows){
  if(flows.length<2)return null;
  const t0=new Date(flows[0].date+'T00:00:00Z').getTime();
  const years=flows.map(f=>(new Date(f.date+'T00:00:00Z').getTime()-t0)/86400000/365.25);
  function npv(r){
    let s=0;
    for(let i=0;i<flows.length;i++)s+=flows[i].amount/Math.pow(1+r,years[i]);
    return s;
  }
  let lo=-0.9999, hi=10;
  let flo=npv(lo), fhi=npv(hi);
  if(!Number.isFinite(flo)||!Number.isFinite(fhi)||flo*fhi>0){
    // try expand
    hi=100; fhi=npv(hi);
    if(flo*fhi>0)return null;
  }
  for(let i=0;i<80;i++){
    const mid=(lo+hi)/2;
    const fm=npv(mid);
    if(Math.abs(fm)<1e-7)return mid;
    if(flo*fm<=0){hi=mid;fhi=fm;} else {lo=mid;flo=fm;}
  }
  return (lo+hi)/2;
}

function irpf(gain){
  if(!(gain>0))return 0;
  const br=[[6000,0.19],[50000,0.21],[200000,0.23],[300000,0.27],[Infinity,0.30]];
  let tax=0, prev=0;
  for(const [lim,rate] of br){
    const top=Math.min(gain,lim);
    if(top>prev)tax+=(top-prev)*rate;
    if(gain<=lim)break;
    prev=lim;
  }
  return tax;
}

function spyPath(state, prices, dates, initialEur){
  const spy=prices&&prices.tickers&&prices.tickers.SPY;
  if(!spy)return dates.map(()=>null);
  const hist=spy.adjHistory&&spy.adjHistory.length?spy.adjHistory:spy.history;
  let shares=0;
  const startPx=histLookup(hist, PX_CUTOFF);
  const startFx=fxOn(prices,'USD',PX_CUTOFF);
  if(!startPx||!startFx)return dates.map(()=>null);
  shares=initialEur*startFx.rate/startPx.close;
  const flows=(state.events||[]).filter(e=>e.type==='aportacio'||e.type==='retirada');
  const out=[];
  let applied=new Set();
  for(const d of dates){
    for(const f of flows){
      if(applied.has(f.id|| (f.date+f.amount+f.type)))continue;
      if(f.date<=d && f.date>=START){
        const eur=toEur((f.type==='retirada'?-1:1)*(num(f.amount)||0), (f.currency||'EUR').toUpperCase(), f.date, prices);
        const px=histLookup(hist, f.date);
        const fx=fxOn(prices,'USD',f.date);
        if(eur!=null&&px&&fx)shares+=eur*fx.rate/px.close;
        applied.add(f.id|| (f.date+f.amount+f.type));
      }
    }
    const px=histLookup(hist, d);
    const fx=fxOn(prices,'USD', d<START?PX_CUTOFF:d);
    out.push(px&&fx?shares*px.close/fx.rate:null);
  }
  return out;
}

function compute(state, prices){
  window._guanysPrices=prices;
  const manual=state.manualPrices||{};
  const initialBook=applyEvents({...state,events:[]});
  const initial=valueAt(initialBook, prices, manual, PX_CUTOFF);
  const currentBook=applyEvents(state);
  const lastDates=[];
  function pushLast(rec){
    if(!rec)return;
    if(rec.lastDate)lastDates.push(rec.lastDate);
    const h=rec.history||[];
    if(h.length)lastDates.push(h[h.length-1][0]);
  }
  if(prices&&prices.tickers){for(const rec of Object.values(prices.tickers))pushLast(rec);}
  if(prices&&prices.fx){for(const rec of Object.values(prices.fx))pushLast(rec);}
  let asOf=PX_CUTOFF;
  for(const d of lastDates)if(d>asOf)asOf=d;
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Madrid'});
  if(asOf>today)asOf=today;
  const current=valueAt(currentBook, prices, manual, asOf);

  let contrib=0, withdraw=0;
  for(const f of currentBook.flows){
    const e=toEur(Math.abs(f.amount), f.currency, f.date, prices);
    if(e==null)continue;
    if(f.amount>=0)contrib+=e; else withdraw+=e;
  }
  const gain=current.total-initial.total-contrib+withdraw;

  // timeline
  const dset=new Set([START]);
  if(prices&&prices.tickers){
    for(const rec of Object.values(prices.tickers))for(const row of (rec.history||[]))if(row[0]>=PX_CUTOFF)dset.add(row[0]<START?START:row[0]);
  }
  for(const ev of (state.events||[]))if(ev.date>=START)dset.add(ev.date);
  dset.add(asOf);
  const dates=[...dset].filter(d=>d>=START&&d<=asOf).sort();

  const values=[];
  const contribSeries=[];
  let cumNet=0;
  const twrParts=[];
  let prevV=initial.total;
  for(const d of dates){
    const book=bookUntil(state,d);
    const val=valueAt(book, prices, manual, d<START?PX_CUTOFF:d);
    const cf=externalEur(book.flows, prices, d);
    cumNet+=cf;
    values.push(val.total);
    contribSeries.push(initial.total+cumNet);
    if(prevV>0){
      const r=(val.total-cf)/prevV-1;
      if(Number.isFinite(r))twrParts.push(r);
    }
    prevV=val.total;
  }
  let twr=1;
  for(const r of twrParts)twr*=1+r;
  twr=twrParts.length? (twr-1)*100 : 0;

  const xflows=[{date:START,amount:-initial.total}];
  for(const f of currentBook.flows){
    const e=toEur(f.amount,f.currency,f.date,prices);
    if(e==null)continue;
    xflows.push({date:f.date,amount:-e});
  }
  xflows.push({date:asOf,amount:current.total});
  xflows.sort((a,b)=>a.date.localeCompare(b.date));
  const xr=xirr(xflows);
  const days=(new Date(asOf+'T00:00:00Z')-new Date(START+'T00:00:00Z'))/86400000;
  const xirrPct=xr==null?null:xr*100;

  const spy=spyPath(state, prices, dates, initial.total);
  const spyNow=spy.length?spy[spy.length-1]:null;

  let realizedEur=0, realizedOk=true;
  for(const r of currentBook.realized){
    if(r.gainEur==null)realizedOk=false; else realizedEur+=r.gainEur;
  }
  let divEur=0;
  for(const d of currentBook.dividends){
    const e=toEur(d.amount,d.currency,d.date,prices);
    if(e!=null)divEur+=e;
  }
  const taxBase=realizedEur+divEur;
  const tax=irpf(taxBase);

  // unrealized vs average cost
  const positions=current.pos.map(p=>{
    let costEur=0, fxMissing=false;
    for(const lot of p.lots){
      const ce=toEur(lot.shares*lot.price+(lot.fee||0), lot.currency, lot.date, prices);
      if(ce==null)fxMissing=true; else costEur+=ce;
    }
    const avg=p.shares?p.costNative/p.shares:0;
    const fxNow=fxOn(prices,p.priceCcy,asOf);
    const unreal=fxMissing?null:p.valueEur-costEur;
    let priceEffect=null, fxEffect=null;
    if(fxNow){
      priceEffect=(p.valueNative-p.costNative)/fxNow.rate;
      if(!fxMissing)fxEffect=unreal-priceEffect;
    }
    return {ticker:p.ticker,yahoo:p.yahoo,group:p.group,shares:p.shares,avg,currency:p.currency,price:p.price,priceDate:p.priceDate,valueEur:p.valueEur,costEur:fxMissing?null:costEur,unreal,priceEffect,fxEffect};
  });

  return {
    asOf, initial, current, gain, contrib, withdraw, twr, xirrPct, days,
    dates, values, contribSeries, spy, spyNow,
    realized:currentBook.realized, realizedEur, divEur, taxBase, tax, realizedOk,
    positions, cash:currentBook.cash, warnings:currentBook.warnings.concat(
      initial.missing.map(x=>'Falta preu inicial: '+x),
      current.missing.map(x=>'Falta preu actual: '+x)
    )
  };
}

window.GuanysCalc={compute,irpf,xirr,loadState,saveState,emptyState,START,KEY};
})();
