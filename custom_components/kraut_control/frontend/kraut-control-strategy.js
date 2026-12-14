// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function Z(a,e){typeof customElements<"u"&&!customElements.get(a)&&customElements.define(a,e)}function st(a){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(e=>e.type===a.type)||window.customCards.push(a))}function Zt(a,e){let t=a?.language||e?.locale?.language||e?.language;return typeof t=="string"&&t.trim()?t.trim():void 0}var Kt=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config"},i=Zt(e,t);i&&(r.language=i);let s=await t.callWS(r);return e?.title?{...s,title:e.title}:s}},Vt=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config",view:e?.view||"growbox"};e?.growbox&&(r.growbox=e.growbox);let i=Zt(e,t);return i&&(r.language=i),{...await t.callWS(r),...e?.title?{title:e.title}:{},...e?.icon?{icon:e.icon}:{},...e?.path?{path:e.path}:{}}}},Wt=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config",section:e?.section||"cockpit"};e?.growbox&&(r.growbox=e.growbox),e?.room&&(r.room=e.room);let i=Zt(e,t);i&&(r.language=i);let s=await t.callWS(r);return typeof e?.column_span=="number"&&Number.isInteger(e.column_span)&&e.column_span>0?{...s,column_span:e.column_span}:s}};Z("ll-strategy-dashboard-kraut-control",Kt);Z("ll-strategy-view-kraut-control",Vt);Z("ll-strategy-section-kraut-control",Wt);var It=globalThis,Dt=It.ShadowRoot&&(It.ShadyCSS===void 0||It.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,qt=Symbol(),xe=new WeakMap,St=class{constructor(e,t,r){if(this._$cssResult$=!0,r!==qt)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o,t=this.t;if(Dt&&e===void 0){let r=t!==void 0&&t.length===1;r&&(e=xe.get(t)),e===void 0&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),r&&xe.set(t,e))}return e}toString(){return this.cssText}},ye=a=>new St(typeof a=="string"?a:a+"",void 0,qt),rt=(a,...e)=>{let t=a.length===1?a[0]:e.reduce((r,i,s)=>r+(o=>{if(o._$cssResult$===!0)return o.cssText;if(typeof o=="number")return o;throw Error("Value passed to 'css' function must be a 'css' function result: "+o+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(i)+a[s+1],a[0]);return new St(t,a,qt)},$e=(a,e)=>{if(Dt)a.adoptedStyleSheets=e.map(t=>t instanceof CSSStyleSheet?t:t.styleSheet);else for(let t of e){let r=document.createElement("style"),i=It.litNonce;i!==void 0&&r.setAttribute("nonce",i),r.textContent=t.cssText,a.appendChild(r)}},Yt=Dt?a=>a:a=>a instanceof CSSStyleSheet?(e=>{let t="";for(let r of e.cssRules)t+=r.cssText;return ye(t)})(a):a;var{is:$r,defineProperty:wr,getOwnPropertyDescriptor:kr,getOwnPropertyNames:Sr,getOwnPropertySymbols:Cr,getPrototypeOf:Tr}=Object,Ht=globalThis,we=Ht.trustedTypes,Ar=we?we.emptyScript:"",Mr=Ht.reactiveElementPolyfillSupport,Ct=(a,e)=>a,Qt={toAttribute(a,e){switch(e){case Boolean:a=a?Ar:null;break;case Object:case Array:a=a==null?a:JSON.stringify(a)}return a},fromAttribute(a,e){let t=a;switch(e){case Boolean:t=a!==null;break;case Number:t=a===null?null:Number(a);break;case Object:case Array:try{t=JSON.parse(a)}catch{t=null}}return t}},Se=(a,e)=>!$r(a,e),ke={attribute:!0,type:String,converter:Qt,reflect:!1,useDefault:!1,hasChanged:Se};Symbol.metadata??=Symbol("metadata"),Ht.litPropertyMetadata??=new WeakMap;var nt=class extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=ke){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){let r=Symbol(),i=this.getPropertyDescriptor(e,r,t);i!==void 0&&wr(this.prototype,e,i)}}static getPropertyDescriptor(e,t,r){let{get:i,set:s}=kr(this.prototype,e)??{get(){return this[t]},set(o){this[t]=o}};return{get:i,set(o){let n=i?.call(this);s?.call(this,o),this.requestUpdate(e,n,r)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??ke}static _$Ei(){if(this.hasOwnProperty(Ct("elementProperties")))return;let e=Tr(this);e.finalize(),e.l!==void 0&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(Ct("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(Ct("properties"))){let t=this.properties,r=[...Sr(t),...Cr(t)];for(let i of r)this.createProperty(i,t[i])}let e=this[Symbol.metadata];if(e!==null){let t=litPropertyMetadata.get(e);if(t!==void 0)for(let[r,i]of t)this.elementProperties.set(r,i)}this._$Eh=new Map;for(let[t,r]of this.elementProperties){let i=this._$Eu(t,r);i!==void 0&&this._$Eh.set(i,t)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){let t=[];if(Array.isArray(e)){let r=new Set(e.flat(1/0).reverse());for(let i of r)t.unshift(Yt(i))}else e!==void 0&&t.push(Yt(e));return t}static _$Eu(e,t){let r=t.attribute;return r===!1?void 0:typeof r=="string"?r:typeof e=="string"?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),this.renderRoot!==void 0&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){let e=new Map,t=this.constructor.elementProperties;for(let r of t.keys())this.hasOwnProperty(r)&&(e.set(r,this[r]),delete this[r]);e.size>0&&(this._$Ep=e)}createRenderRoot(){let e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return $e(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,r){this._$AK(e,r)}_$ET(e,t){let r=this.constructor.elementProperties.get(e),i=this.constructor._$Eu(e,r);if(i!==void 0&&r.reflect===!0){let s=(r.converter?.toAttribute!==void 0?r.converter:Qt).toAttribute(t,r.type);this._$Em=e,s==null?this.removeAttribute(i):this.setAttribute(i,s),this._$Em=null}}_$AK(e,t){let r=this.constructor,i=r._$Eh.get(e);if(i!==void 0&&this._$Em!==i){let s=r.getPropertyOptions(i),o=typeof s.converter=="function"?{fromAttribute:s.converter}:s.converter?.fromAttribute!==void 0?s.converter:Qt;this._$Em=i;let n=o.fromAttribute(t,s.type);this[i]=n??this._$Ej?.get(i)??n,this._$Em=null}}requestUpdate(e,t,r,i=!1,s){if(e!==void 0){let o=this.constructor;if(i===!1&&(s=this[e]),r??=o.getPropertyOptions(e),!((r.hasChanged??Se)(s,t)||r.useDefault&&r.reflect&&s===this._$Ej?.get(e)&&!this.hasAttribute(o._$Eu(e,r))))return;this.C(e,t,r)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(e,t,{useDefault:r,reflect:i,wrapped:s},o){r&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,o??t??this[e]),s!==!0||o!==void 0)||(this._$AL.has(e)||(this.hasUpdated||r||(t=void 0),this._$AL.set(e,t)),i===!0&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(t){Promise.reject(t)}let e=this.scheduleUpdate();return e!=null&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[i,s]of this._$Ep)this[i]=s;this._$Ep=void 0}let r=this.constructor.elementProperties;if(r.size>0)for(let[i,s]of r){let{wrapped:o}=s,n=this[i];o!==!0||this._$AL.has(i)||n===void 0||this.C(i,void 0,s,n)}}let e=!1,t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(r=>r.hostUpdate?.()),this.update(t)):this._$EM()}catch(r){throw e=!1,this._$EM(),r}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(t=>t.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(t=>this._$ET(t,this[t])),this._$EM()}updated(e){}firstUpdated(e){}};nt.elementStyles=[],nt.shadowRootOptions={mode:"open"},nt[Ct("elementProperties")]=new Map,nt[Ct("finalized")]=new Map,Mr?.({ReactiveElement:nt}),(Ht.reactiveElementVersions??=[]).push("2.1.2");var ae=globalThis,Ce=a=>a,Nt=ae.trustedTypes,Te=Nt?Nt.createPolicy("lit-html",{createHTML:a=>a}):void 0,Pe="$lit$",pt=`lit$${Math.random().toFixed(9).slice(2)}$`,Fe="?"+pt,Lr=`<${Fe}>`,gt=document,At=()=>gt.createComment(""),Mt=a=>a===null||typeof a!="object"&&typeof a!="function",se=Array.isArray,Rr=a=>se(a)||typeof a?.[Symbol.iterator]=="function",Xt=`[ 	
\f\r]`,Tt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,Ae=/-->/g,Me=/>/g,ht=RegExp(`>|${Xt}(?:([^\\s"'>=/]+)(${Xt}*=${Xt}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),Le=/'/g,Re=/"/g,Ie=/^(?:script|style|textarea|title)$/i,oe=a=>(e,...t)=>({_$litType$:a,strings:e,values:t}),h=oe(1),mt=oe(2),Ai=oe(3),lt=Symbol.for("lit-noChange"),f=Symbol.for("lit-nothing"),Ee=new WeakMap,ut=gt.createTreeWalker(gt,129);function De(a,e){if(!se(a)||!a.hasOwnProperty("raw"))throw Error("invalid template strings array");return Te!==void 0?Te.createHTML(e):e}var Er=(a,e)=>{let t=a.length-1,r=[],i,s=e===2?"<svg>":e===3?"<math>":"",o=Tt;for(let n=0;n<t;n++){let c=a[n],l,u,p=-1,d=0;for(;d<c.length&&(o.lastIndex=d,u=o.exec(c),u!==null);)d=o.lastIndex,o===Tt?u[1]==="!--"?o=Ae:u[1]!==void 0?o=Me:u[2]!==void 0?(Ie.test(u[2])&&(i=RegExp("</"+u[2],"g")),o=ht):u[3]!==void 0&&(o=ht):o===ht?u[0]===">"?(o=i??Tt,p=-1):u[1]===void 0?p=-2:(p=o.lastIndex-u[2].length,l=u[1],o=u[3]===void 0?ht:u[3]==='"'?Re:Le):o===Re||o===Le?o=ht:o===Ae||o===Me?o=Tt:(o=ht,i=void 0);let m=o===ht&&a[n+1].startsWith("/>")?" ":"";s+=o===Tt?c+Lr:p>=0?(r.push(l),c.slice(0,p)+Pe+c.slice(p)+pt+m):c+pt+(p===-2?n:m)}return[De(a,s+(a[t]||"<?>")+(e===2?"</svg>":e===3?"</math>":"")),r]},Lt=class a{constructor({strings:e,_$litType$:t},r){let i;this.parts=[];let s=0,o=0,n=e.length-1,c=this.parts,[l,u]=Er(e,t);if(this.el=a.createElement(l,r),ut.currentNode=this.el.content,t===2||t===3){let p=this.el.content.firstChild;p.replaceWith(...p.childNodes)}for(;(i=ut.nextNode())!==null&&c.length<n;){if(i.nodeType===1){if(i.hasAttributes())for(let p of i.getAttributeNames())if(p.endsWith(Pe)){let d=u[o++],m=i.getAttribute(p).split(pt),g=/([.?@])?(.*)/.exec(d);c.push({type:1,index:s,name:g[2],strings:m,ctor:g[1]==="."?te:g[1]==="?"?ee:g[1]==="@"?re:xt}),i.removeAttribute(p)}else p.startsWith(pt)&&(c.push({type:6,index:s}),i.removeAttribute(p));if(Ie.test(i.tagName)){let p=i.textContent.split(pt),d=p.length-1;if(d>0){i.textContent=Nt?Nt.emptyScript:"";for(let m=0;m<d;m++)i.append(p[m],At()),ut.nextNode(),c.push({type:2,index:++s});i.append(p[d],At())}}}else if(i.nodeType===8)if(i.data===Fe)c.push({type:2,index:s});else{let p=-1;for(;(p=i.data.indexOf(pt,p+1))!==-1;)c.push({type:7,index:s}),p+=pt.length-1}s++}}static createElement(e,t){let r=gt.createElement("template");return r.innerHTML=e,r}};function vt(a,e,t=a,r){if(e===lt)return e;let i=r!==void 0?t._$Co?.[r]:t._$Cl,s=Mt(e)?void 0:e._$litDirective$;return i?.constructor!==s&&(i?._$AO?.(!1),s===void 0?i=void 0:(i=new s(a),i._$AT(a,t,r)),r!==void 0?(t._$Co??=[])[r]=i:t._$Cl=i),i!==void 0&&(e=vt(a,i._$AS(a,e.values),i,r)),e}var Jt=class{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){let{el:{content:t},parts:r}=this._$AD,i=(e?.creationScope??gt).importNode(t,!0);ut.currentNode=i;let s=ut.nextNode(),o=0,n=0,c=r[0];for(;c!==void 0;){if(o===c.index){let l;c.type===2?l=new Rt(s,s.nextSibling,this,e):c.type===1?l=new c.ctor(s,c.name,c.strings,this,e):c.type===6&&(l=new ie(s,this,e)),this._$AV.push(l),c=r[++n]}o!==c?.index&&(s=ut.nextNode(),o++)}return ut.currentNode=gt,i}p(e){let t=0;for(let r of this._$AV)r!==void 0&&(r.strings!==void 0?(r._$AI(e,r,t),t+=r.strings.length-2):r._$AI(e[t])),t++}},Rt=class a{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,r,i){this.type=2,this._$AH=f,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=r,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode,t=this._$AM;return t!==void 0&&e?.nodeType===11&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=vt(this,e,t),Mt(e)?e===f||e==null||e===""?(this._$AH!==f&&this._$AR(),this._$AH=f):e!==this._$AH&&e!==lt&&this._(e):e._$litType$!==void 0?this.$(e):e.nodeType!==void 0?this.T(e):Rr(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==f&&Mt(this._$AH)?this._$AA.nextSibling.data=e:this.T(gt.createTextNode(e)),this._$AH=e}$(e){let{values:t,_$litType$:r}=e,i=typeof r=="number"?this._$AC(e):(r.el===void 0&&(r.el=Lt.createElement(De(r.h,r.h[0]),this.options)),r);if(this._$AH?._$AD===i)this._$AH.p(t);else{let s=new Jt(i,this),o=s.u(this.options);s.p(t),this.T(o),this._$AH=s}}_$AC(e){let t=Ee.get(e.strings);return t===void 0&&Ee.set(e.strings,t=new Lt(e)),t}k(e){se(this._$AH)||(this._$AH=[],this._$AR());let t=this._$AH,r,i=0;for(let s of e)i===t.length?t.push(r=new a(this.O(At()),this.O(At()),this,this.options)):r=t[i],r._$AI(s),i++;i<t.length&&(this._$AR(r&&r._$AB.nextSibling,i),t.length=i)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){let r=Ce(e).nextSibling;Ce(e).remove(),e=r}}setConnected(e){this._$AM===void 0&&(this._$Cv=e,this._$AP?.(e))}},xt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,r,i,s){this.type=1,this._$AH=f,this._$AN=void 0,this.element=e,this.name=t,this._$AM=i,this.options=s,r.length>2||r[0]!==""||r[1]!==""?(this._$AH=Array(r.length-1).fill(new String),this.strings=r):this._$AH=f}_$AI(e,t=this,r,i){let s=this.strings,o=!1;if(s===void 0)e=vt(this,e,t,0),o=!Mt(e)||e!==this._$AH&&e!==lt,o&&(this._$AH=e);else{let n=e,c,l;for(e=s[0],c=0;c<s.length-1;c++)l=vt(this,n[r+c],t,c),l===lt&&(l=this._$AH[c]),o||=!Mt(l)||l!==this._$AH[c],l===f?e=f:e!==f&&(e+=(l??"")+s[c+1]),this._$AH[c]=l}o&&!i&&this.j(e)}j(e){e===f?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}},te=class extends xt{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===f?void 0:e}},ee=class extends xt{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==f)}},re=class extends xt{constructor(e,t,r,i,s){super(e,t,r,i,s),this.type=5}_$AI(e,t=this){if((e=vt(this,e,t,0)??f)===lt)return;let r=this._$AH,i=e===f&&r!==f||e.capture!==r.capture||e.once!==r.once||e.passive!==r.passive,s=e!==f&&(r===f||i);i&&this.element.removeEventListener(this.name,this,r),s&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}},ie=class{constructor(e,t,r){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=r}get _$AU(){return this._$AM._$AU}_$AI(e){vt(this,e)}};var Pr=ae.litHtmlPolyfillSupport;Pr?.(Lt,Rt),(ae.litHtmlVersions??=[]).push("3.3.3");var He=(a,e,t)=>{let r=t?.renderBefore??e,i=r._$litPart$;if(i===void 0){let s=t?.renderBefore??null;r._$litPart$=i=new Rt(e.insertBefore(At(),s),s,void 0,t??{})}return i._$AI(a),i};var ne=globalThis,V=class extends nt{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){let t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=He(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return lt}};V._$litElement$=!0,V.finalized=!0,ne.litElementHydrateSupport?.({LitElement:V});var Fr=ne.litElementPolyfillSupport;Fr?.({LitElement:V});(ne.litElementVersions??=[]).push("4.2.2");var Ne={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},Be={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"},csv:{ext:"csv",mimeType:"text/csv;charset=utf-8"}};function ze(a){let e=String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0];return Ne[e]||Ne.en}function Oe(a){return String(a||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function Ir(a,e="current",t="markdown",r=new Date){let s=Be[t==="json"||t==="csv"?t:"markdown"],o=r.toISOString().slice(0,10),n=Oe(a),c=Oe(e);return`kraut-control-${n}-${c}-${o}.${s.ext}`}function Dr(a,e="markdown"){let t=a,r=t?.response??t??{},i=e==="json"||e==="csv"?e:"markdown",s=Be[i],o="";return i==="markdown"?o=String(r.content??r.markdown??""):i==="csv"?o=String(r.content??r.csv??""):o=`${JSON.stringify(r,null,2)}
`,{content:o,mimeType:s.mimeType,ext:s.ext}}function Hr({content:a,mimeType:e,filename:t}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let r=new Blob([a],{type:e}),i=URL.createObjectURL(r);try{let s=document.createElement("a");s.href=i,s.download=t,s.rel="noopener",s.style.display="none",document.body?.appendChild?.(s),s.click(),s.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(i),1e3):URL.revokeObjectURL?.(i)}}async function ce(a,{entityId:e,growboxName:t="Growbox",runSelection:r="current",format:i="markdown"}){if(!a||typeof a.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!e)throw new Error("Missing growbox status entity");let s=i==="json"||i==="csv"?i:"markdown",o=r==="latest"||r==="all"?r:"current",n=await a.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:e},service_data:{run_selection:o,format:s,include_statistics:!0,include_timelapse:!0,save_to_file:!1},return_response:!0}),c=Dr(n,s),l=Ir(t,o,s);return Hr({content:c.content,mimeType:c.mimeType,filename:l}),{filename:l,bytes:c.content.length}}var le=class extends V{constructor(){super();this._hass=null;this._hydrating=!1;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=rt`
    :host {
      display: block;
    }
    ha-card {
      padding: 12px 14px;
    }
    .dl-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }
    .dl-title {
      font-size: 0.92rem;
      font-weight: 600;
      color: var(--primary-text-color);
    }
    .dl-controls {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .dl-select {
      flex: 1 1 180px;
      min-height: 36px;
      padding: 6px 10px;
      border-radius: 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      color: var(--primary-text-color);
      font-size: 0.82rem;
      font-weight: 500;
    }
    .dl-btn-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .dl-btn {
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      color: var(--primary-text-color);
      border-radius: 999px;
      padding: 6px 12px;
      min-height: 36px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .dl-btn:hover:not(:disabled) {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .dl-btn:disabled {
      opacity: 0.55;
      cursor: wait;
    }
    .dl-btn:focus-visible,
    .dl-select:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }
    .dl-status {
      margin-top: 8px;
      font-size: 0.78rem;
      color: var(--secondary-text-color);
    }
    .dl-status.is-error {
      color: var(--error-color, #d9534f);
    }
    .dl-status.is-ok {
      color: var(--success-color, #2e7d32);
    }
  `}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){let r=this._langKey;this._hass=t;let i=this._resolvedLang();i!==r&&(this._langKey=i),!this._resolvedEntity&&t&&!this._hydrating&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._hass?.locale?.language||this._hass?.language||this._config.language||"en"}async _hydrateEntity(){if(!(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)){this._hydrating=!0;try{let t={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(t.growbox=this._config.growbox);let r=await this._hass.callWS(t);r?.found&&r.status_entity_id&&(this._resolvedEntity=r.status_entity_id,!this._resolvedName&&r.growbox&&(this._resolvedName=r.growbox))}catch{}finally{this._hydrating=!1}}}async _handleDownload(t){let r=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!r)return;let i=ze(this._resolvedLang());this._busy=!0,this._statusText=i.busy,this._statusKind="";try{let s=await ce(this._hass,{entityId:r,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:t});this._statusText=i.done.replace("{filename}",s.filename),this._statusKind="is-ok"}catch(s){let o=s instanceof Error?s.message:String(s);this._statusText=`${i.error} ${o}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(t){let i=t.target?.value;(i==="current"||i==="latest"||i==="all")&&(this._scope=i)}render(){let t=ze(this._langKey),r=!!(this._config.entity||this._resolvedEntity),i=this._busy||!r;return h`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${t.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select"
            aria-label=${t.scope_label}
            ?disabled=${i}
            .value=${this._scope}
            @change=${this._onScopeChange}
          >
            <option value="current" ?selected=${this._scope==="current"}>
              ${t.scope_current}
            </option>
            <option value="latest" ?selected=${this._scope==="latest"}>
              ${t.scope_latest}
            </option>
            <option value="all" ?selected=${this._scope==="all"}>
              ${t.scope_all}
            </option>
          </select>
          <div class="dl-btn-group">
            <button
              type="button"
              class="dl-btn"
              data-report-format="markdown"
              ?disabled=${i}
              @click=${()=>this._handleDownload("markdown")}
            >
              ⬇ ${t.btn_markdown}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="json"
              ?disabled=${i}
              @click=${()=>this._handleDownload("json")}
            >
              ⬇ ${t.btn_json}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="csv"
              ?disabled=${i}
              @click=${()=>this._handleDownload("csv")}
            >
              ⬇ ${t.btn_csv}
            </button>
          </div>
        </div>
        ${this._statusText?h`<div class="dl-status ${this._statusKind}" role="status">
              ${this._statusText}
            </div>`:f}
      </ha-card>
    `}};Z("kraut-control-report-download-card",le);st({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, CSV).",preview:!0});var Ue=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],Ge=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],je={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function Nr(a,e,t=1600){if(!Number.isFinite(a)||!Number.isFinite(e)||a<=0||e<=0)return{width:0,height:0};let r=Math.max(1,Math.round(t)),i=Math.max(a,e);if(i<=r)return{width:Math.round(a),height:Math.round(e)};let s=r/i;return{width:Math.max(1,Math.round(a*s)),height:Math.max(1,Math.round(e*s))}}function zr(a){let e=[];for(let r=0;r<a.length;r+=32768)e.push(String.fromCharCode(...a.subarray(r,r+32768)));return btoa(e.join(""))}async function Or(a){if(typeof FileReader<"u")return await new Promise((r,i)=>{let s=new FileReader;s.onload=()=>{typeof s.result=="string"?r(s.result):i(new Error("Could not read image file."))},s.onerror=()=>i(new Error("Could not read image file.")),s.readAsDataURL(a)});let e=await a.arrayBuffer();return`data:${a.type||"image/jpeg"};base64,${zr(new Uint8Array(e))}`}function Ke(a){let e=/^data:([^;]+);base64,(.+)$/i.exec(a);return e?{mimeType:e[1].toLowerCase(),base64:e[2]}:{mimeType:"image/jpeg",base64:a}}function Br(a){return new Promise((e,t)=>{let r=new Image;r.onload=()=>e(r),r.onerror=()=>t(new Error("Failed to decode image.")),r.src=a})}async function Ve(a,e=1600,t=.84){let r=await Or(a),i=Ke(r);if(typeof document<"u"&&typeof Image<"u")try{let s=await Br(r),o=s.naturalWidth||s.width,n=s.naturalHeight||s.height,c=Nr(o,n,e);if(c.width>0&&c.height>0){let l=document.createElement("canvas");l.width=c.width,l.height=c.height;let u=l.getContext?.("2d");if(u){u.drawImage(s,0,0,c.width,c.height);let p=l.toDataURL("image/jpeg",t),d=Ke(p);if(d.base64&&d.mimeType==="image/jpeg")return{base64:d.base64,previewUrl:p,mimeType:"image/jpeg"}}}}catch{}return{base64:i.base64,previewUrl:r,mimeType:i.mimeType}}function zt(a){return .61094*Math.exp(17.625*a/(a+243.04))}function _(a,e=".",t=null){let r=Number(a);if(!Number.isFinite(r))return String(a??"");let i;if(t!==null)i=r.toFixed(t);else{let s=Math.round(r*10)/10;i=Number.isInteger(s)?String(s):s.toFixed(1)}return e&&e!=="."?i.replace(".",e):i}function de(a,e){return zt(a)*(e/100)*2166.74/(a+273.15)}function Ur(a,e,t){let i=de(a,e)*(t+273.15)/2166.74,s=zt(t);return Math.min(100,Math.max(1,i/s*100))}function Gr(a,e,t){if(a<=0||a<=e)return{tapL:t,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let r=Math.min(1,Math.max(0,e/a)),i=t*r,s=Math.max(0,t-i),o=Math.round(r*100);return{tapL:i,roL:s,tapPct:o,roPct:100-o,noRoNeeded:!1}}function yt(a,e,t){let r=a+t,i=zt(a)*(e/100),s=Math.max(0,zt(r)-i),o=Math.log(e/100)+17.625*a/(243.04+a),n=243.04*o/(17.625-o),c=r-n;return{leafTempC:r,leafVpd:s,dewPointC:n,spreadC:c}}function B(a,e,t){return!Array.isArray(e)||e.length<2||!Number.isFinite(a)?"badge-soft":a>=e[0]&&a<=e[1]?"badge-ok":a>=e[0]-t&&a<=e[1]+t?"badge-warn":"badge-danger"}function We(a,e,t,r,i,s,o){if(!o||!Array.isArray(e)||e.length<2||!Number.isFinite(a))return null;let n=`${_(e[0],s,r)}\u2013${_(e[1],s,r)} ${t}`.trim();return a<e[0]?{text:i.calc_tent_low.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:a>e[1]?{text:i.calc_tent_high.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:{text:i.calc_tent_in.replace("{tent}",o).replace("{band}",n),cls:"badge-ok"}}function jr(a,e){return a<12?{cls:"badge-info",text:e.dli_bands.low}:a<=18?{cls:"badge-info",text:e.dli_bands.seedling}:a<=40?{cls:"badge-ok",text:e.dli_bands.veg}:a<=50?{cls:"badge-ok",text:e.dli_bands.flower}:{cls:"badge-warn",text:e.dli_bands.high}}function Kr(a,e){return a<.4?{cls:"badge-danger",text:e.vpd_bands.low}:a<=.8?{cls:"badge-info",text:e.vpd_bands.seedling}:a<=1.2?{cls:"badge-ok",text:e.vpd_bands.veg}:a<=1.6?{cls:"badge-ok",text:e.vpd_bands.flower}:{cls:"badge-warn",text:e.vpd_bands.high}}function Vr(a,e){return a>=3?{cls:"badge-ok",text:e.mold_safe}:a>=2?{cls:"badge-warn",text:e.mold_watch}:{cls:"badge-danger",text:e.mold_risk}}function Wr(a,e){return a>=75?{text:e.calc_night_risk,cls:"badge-danger"}:a>=62?{text:e.calc_night_watch,cls:"badge-warn"}:{text:e.calc_night_safe,cls:"badge-ok"}}function Zr(a,e){return a>=1?{text:e.calc_intake_dry,cls:"badge-ok"}:a>.2?{text:e.calc_intake_marginal,cls:"badge-warn"}:{text:e.calc_intake_wet,cls:"badge-danger"}}function Ze(a,e,t){let r=e.ui,i=e.decimal_sep||".",s=e.number_locale||"en-US",o=a.dliMode==="dli_to_ppfd",n=o?a.targetDli:a.ppfd*a.hours*3600/1e6,c=o?Math.round(a.targetDli*1e6/(a.hours*3600)):a.ppfd,l=Math.round(c/.0185),u=yt(a.airTemp,a.rh,a.leafOffset),p=Ur(a.airTemp,a.rh,a.nightTemp),d=de(a.airTemp,a.rh),m=de(a.roomTemp,a.roomRh),g=d-m,k=Gr(a.tapEc,a.baseEc,a.mixLiters),$=k.noRoNeeded?r.calc_ro_none:r.calc_ro_ratio.replace("{tap}",String(k.tapPct)).replace("{ro}",String(k.roPct)).replace("{ec}",_(a.baseEc,i,2));return{sep:i,numLocale:s,isRev:o,dli:n,effPpfd:c,luxEst:l,luxStr:l.toLocaleString(s),dliState:jr(n,r),dliTentBadge:We(n,t?.targets?.dli,"mol/m\xB2/d",0,r,i,t?.name),metrics:u,vpdState:Kr(u.leafVpd,r),moldState:Vr(u.spreadC,r),vpdTentBadge:We(u.leafVpd,t?.targets?.vpd_kpa,"kPa",2,r,i,t?.name),nightRh:p,tentAh:d,roomAh:m,deltaAh:g,nightState:Wr(p,r),intakeState:Zr(g,r),ppm500:Math.round(a.ecVal*500),ppm640:Math.round(a.ecVal*640),ppm700:Math.round(a.ecVal*700),mix:k,mixNote:$}}function y(a){return String(a??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function X(a,e){if(!e||!a?.states)return null;let t=a.states[e];if(!t||t.state==="unavailable"||t.state==="unknown")return null;let r=Number(t.state);return Number.isFinite(r)?r:null}function qe(a,e){if(!e||!a?.states)return null;let t=a.states[e];return!t||t.state==="unavailable"||t.state==="unknown"?null:t.state==="on"}function Ye(a,e){if(!a)return null;let t=a.entities||{},r=a.snapshot||{},i=X(e,t.temp)??(Number.isFinite(r.air_temp_c)?Number(r.air_temp_c):null),s=X(e,t.rh)??(Number.isFinite(r.rh_pct)?Number(r.rh_pct):null),o=X(e,t.vpd),n=X(e,t.dp_spread),c=qe(e,t.condensation_risk),l=X(e,t.dli),u=X(e,t.ppfd)??(Number.isFinite(r.ppfd)?Number(r.ppfd):null),p=qe(e,t.drying_eq),d=X(e,t.room_temp)??(Number.isFinite(r.room_temp_c)?Number(r.room_temp_c):null),m=X(e,t.room_rh)??(Number.isFinite(r.room_rh_pct)?Number(r.room_rh_pct):null),k=(t.status&&e?.states?e.states[t.status]:void 0)?.attributes?.is_lights_on,$=typeof k=="boolean"?k:typeof a.is_lights_on=="boolean"?a.is_lights_on:!0,A=$?Number.isFinite(a.day_leaf_offset_c)?Number(a.day_leaf_offset_c):-1.5:Number.isFinite(a.night_leaf_offset_c)?Number(a.night_leaf_offset_c):0,I=Number.isFinite(r.leaf_offset_c)?Number(r.leaf_offset_c):A,L=n!==null?n:i!==null&&s!==null&&s>0?yt(i,s,I).spreadC:null,M=(Array.isArray(t.zones)?t.zones:[]).map(S=>({name:S.name,substrate:S.substrate,vwc:X(e,S.vwc),ec:X(e,S.ec),ph:X(e,S.ph),waterTemp:X(e,S.water_temp)})),H=(Array.isArray(t.jars)?t.jars:[]).map(S=>({name:S.name,rh:X(e,S.rh),burpThreshold:S.burp_threshold??64}));return{temp:i,rh:s,vpd:o,dpSpread:L,condRisk:c,dli:l,ppfd:u,dryingEq:p,roomTemp:d,roomRh:m,isLightsOn:$,leafOffset:I,hoursOn:a.targets?.hours_on??r.hours_on??null,zones:M,jars:H,tentName:a.name}}function Ot(a){return h`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${a.label}</span>
        <span class="badge ${a.cls}">${a.valStr}</span>
      </div>
      ${a.targetStr?h`<div class="hint">${a.targetStr}</div>`:f}
    </div>
  `}function qr(a,e){return!Array.isArray(e)||e.length<2||!Number.isFinite(a)?"badge-soft":a>e[1]+5?"badge-danger":a>e[1]?"badge-warn":a>=e[0]?"badge-ok":"badge-soft"}function Qe(a,e,t,r){if(!a||!e)return f;let i=a.targets||{},s=e.isLightsOn===!1&&i.night_temp_c?i.night_temp_c:i.day_temp_c,o=[];if(e.temp!==null){let l=s?`${t.live_target_prefix}: ${_(s[0],r,1)}\u2013${_(s[1],r,1)} \xB0C`:"";o.push({label:t.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,r,1)} \xB0C`,targetStr:l,cls:B(e.temp,s,1.5)})}if(e.rh!==null){let l=i.rh_pct,u=Number.isFinite(i.max_rh_pct)&&e.rh>Number(i.max_rh_pct)?"badge-danger":B(e.rh,l,5),p=l?`${t.live_target_prefix}: ${_(l[0],r,0)}\u2013${_(l[1],r,0)}%`:"";o.push({label:t.col_rh,valStr:`${_(e.rh,r,0)}%`,targetStr:p,cls:u})}if(e.vpd!==null){let l=i.vpd_kpa,u=l?`${t.live_target_prefix}: ${_(l[0],r,2)}\u2013${_(l[1],r,2)} kPa`:"";o.push({label:t.col_vpd,valStr:`${_(e.vpd,r,2)} kPa`,targetStr:u,cls:B(e.vpd,l,.2)})}if(e.dpSpread!==null){let l=i.dp_spread_c??2.5,u=e.dpSpread>=l?"badge-ok":e.dpSpread>=l-.8?"badge-warn":"badge-danger";o.push({label:t.calc_dp_spread,valStr:`${_(e.dpSpread,r,1)} \xB0C`,targetStr:`${t.live_target_prefix}: \u2265 ${_(l,r,1)} \xB0C`,cls:u})}if(e.dli!==null){let l=i.dli,u=l?`${t.live_target_prefix}: ${_(l[0],r,0)}\u2013${_(l[1],r,0)}`:"";o.push({label:t.col_dli,valStr:`${_(e.dli,r,1)} mol/m\xB2/d`,targetStr:u,cls:qr(e.dli,l)})}if(e.ppfd!==null){let l=i.ppfd,u=l?`${t.live_target_prefix}: ${l[0]}\u2013${l[1]}`:"";o.push({label:t.col_ppfd,valStr:`${Math.round(e.ppfd)} \xB5mol`,targetStr:u,cls:B(e.ppfd,l,100)})}let n=[];for(let l of e.zones){if(l.vwc!==null&&n.push({label:`${l.name} \xB7 VWC`,valStr:`${_(l.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),l.ph!==null){let u=l.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];n.push({label:`${l.name} \xB7 pH`,valStr:_(l.ph,r,2),targetStr:`${t.live_target_prefix}: ${_(u[0],r,1)}\u2013${_(u[1],r,1)}`,cls:B(l.ph,u,.3)})}l.ec!==null&&n.push({label:`${l.name} \xB7 EC`,valStr:`${_(l.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"}),l.waterTemp!==null&&n.push({label:`${l.name} \xB7 H\u2082O`,valStr:`${_(l.waterTemp,r,1)} \xB0C`,targetStr:`${t.live_target_prefix}: 18\u201322 \xB0C`,cls:B(l.waterTemp,[18,22],2)})}let c=[];a.phase==="drying"&&e.dryingEq!==null&&c.push({label:"60/60",valStr:e.dryingEq?t.live_eq_ready:t.live_eq_pending,targetStr:"",cls:e.dryingEq?"badge-ok":"badge-soft"});for(let l of e.jars)if(l.rh!==null){let u=l.rh>=l.burpThreshold?"badge-danger":B(l.rh,[58,62],2),p=l.rh>=l.burpThreshold?t.live_burp_due:t.live_jar_ok;c.push({label:l.name,valStr:`${_(l.rh,r,1)}%`,targetStr:p,cls:u})}return!o.length&&!n.length&&!c.length?f:h`
    <div class="live-box">
      <div class="panel-title" style="margin-bottom: 8px;">
        ⚡ ${t.live_now_title.replace("{tent}",a.name)}
      </div>
      ${o.length?h`<div class="live-grid">${o.map(Ot)}</div>`:f}
      ${n.length?h`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_substrate_title}
            </div>
            <div class="live-grid">${n.map(Ot)}</div>
          `:f}
      ${c.length?h`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_postharvest_title}
            </div>
            <div class="live-grid">${c.map(Ot)}</div>
          `:f}
    </div>
  `}function Xe(a,e,t,r,i){if(!a||!e)return f;let s=je[t]||"light_heat",o=a.targets||{},n=e.isLightsOn===!1&&o.night_temp_c?o.night_temp_c:o.day_temp_c,c=[];if(s==="light_heat")e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,i,1)} \xB0C`,targetStr:"",cls:B(e.temp,n,1.5)}),e.vpd!==null&&c.push({label:r.col_vpd,valStr:`${_(e.vpd,i,2)} kPa`,targetStr:"",cls:B(e.vpd,o.vpd_kpa,.2)}),e.ppfd!==null?c.push({label:r.col_ppfd,valStr:`${Math.round(e.ppfd)} \xB5mol`,targetStr:"",cls:B(e.ppfd,o.ppfd,100)}):e.dli!==null&&c.push({label:r.col_dli,valStr:`${_(e.dli,i,1)} mol/m\xB2/d`,targetStr:"",cls:B(e.dli,o.dli,5)});else if(s==="nutrients_vpd"){e.vpd!==null&&c.push({label:r.col_vpd,valStr:`${_(e.vpd,i,2)} kPa`,targetStr:"",cls:B(e.vpd,o.vpd_kpa,.2)});for(let l of e.zones){if(l.ph!==null){let u=l.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];c.push({label:`${l.name} \xB7 pH`,valStr:_(l.ph,i,2),targetStr:"",cls:B(l.ph,u,.3)})}l.ec!==null&&c.push({label:`${l.name} \xB7 EC`,valStr:`${_(l.ec,i,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(s==="mold"){if(e.rh!==null){let l=Number.isFinite(o.max_rh_pct)&&e.rh>Number(o.max_rh_pct)?"badge-danger":B(e.rh,o.rh_pct,5);c.push({label:r.col_rh,valStr:`${_(e.rh,i,0)}%`,targetStr:"",cls:l})}if(e.dpSpread!==null){let l=o.dp_spread_c??2.5;c.push({label:r.calc_dp_spread,valStr:`${_(e.dpSpread,i,1)} \xB0C`,targetStr:"",cls:e.dpSpread>=l?"badge-ok":"badge-danger"})}e.condRisk!==null&&c.push({label:"Dew / Mold",valStr:e.condRisk?r.condensation_on:r.condensation_off,targetStr:"",cls:e.condRisk?"badge-danger":"badge-ok"})}else if(s==="roots"){for(let l of e.zones)l.vwc!==null&&c.push({label:`${l.name} \xB7 VWC`,valStr:`${_(l.vwc,i,1)}%`,targetStr:"",cls:"badge-soft"}),l.waterTemp!==null&&c.push({label:`${l.name} \xB7 H\u2082O`,valStr:`${_(l.waterTemp,i,1)} \xB0C`,targetStr:"",cls:B(l.waterTemp,[18,22],2)});!c.length&&e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,i,1)} \xB0C`,targetStr:"",cls:B(e.temp,n,1.5)})}else s==="pests"&&(e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,i,1)} \xB0C`,targetStr:"",cls:B(e.temp,n,1.5)}),e.rh!==null&&c.push({label:r.col_rh,valStr:`${_(e.rh,i,0)}%`,targetStr:"",cls:B(e.rh,o.rh_pct,5)}));return c.length?h`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${r.live_diag_title.replace("{tent}",a.name)}
      </div>
      <div class="live-grid">${c.map(Ot)}</div>
    </div>
  `:f}var Je=rt`
  :host {
    display: block;
  }
  ha-card {
    padding: 16px;
    color: var(--primary-text-color);
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .title {
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .subtitle {
    font-size: 0.85rem;
    color: var(--secondary-text-color);
    margin-top: 2px;
  }
  .lang-switch {
    display: inline-flex;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    border-radius: 999px;
    overflow: hidden;
  }
  .lang-btn {
    border: 0;
    background: transparent;
    color: var(--secondary-text-color);
    padding: 6px 12px;
    min-height: 36px;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
  }
  .lang-btn.active {
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
  .tab-bar {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .tab-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: transparent;
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 8px 14px;
    min-height: 36px;
    font-size: 0.88rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .tab-btn.active {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .step-label {
    font-size: 0.84rem;
    font-weight: 600;
    color: var(--secondary-text-color);
    margin: 10px 0 6px;
  }
  .pill-row,
  .preset-row,
  .status-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .pill,
  .mini-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    border-radius: 10px;
    padding: 8px 12px;
    min-height: 36px;
    font-size: 0.83rem;
    cursor: pointer;
    text-align: left;
  }
  .mini-btn {
    padding: 6px 11px;
    min-height: 34px;
    font-size: 0.8rem;
  }
  .pill.active,
  .mini-btn.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    font-weight: 600;
  }
  .result-box,
  .panel-card,
  .chapter-card {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    border-radius: 12px;
    padding: 14px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
  }
  .result-box {
    margin-top: 10px;
  }
  .result-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .eyebrow {
    font-size: 0.74rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .result-title,
  .panel-title {
    font-size: 1.02rem;
    font-weight: 600;
  }
  .panel-title {
    margin-bottom: 10px;
  }
  .result-subhead {
    font-size: 0.84rem;
    font-weight: 600;
    margin: 10px 0 4px;
  }
  .result-text {
    margin: 4px 0;
    font-size: 0.9rem;
    line-height: 1.48;
  }
  .clean-list {
    margin: 4px 0 8px;
    padding-left: 18px;
    font-size: 0.88rem;
    line-height: 1.48;
  }
  .clean-list li {
    margin-bottom: 4px;
  }
  .result-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .hint {
    font-size: 0.8rem;
    color: var(--secondary-text-color);
  }
  .link-btn {
    display: inline-block;
    color: var(--primary-color, #03a9f4);
    font-size: 0.84rem;
    font-weight: 600;
    text-decoration: none;
  }
  .link-btn:hover {
    text-decoration: underline;
  }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 0.76rem;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.3;
  }
  .badge-soft {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
  }
  .badge-accent {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    color: var(--primary-text-color);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
  }
  .badge-ok {
    background: rgba(76, 175, 80, 0.18);
    color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, var(--primary-text-color));
    border: 1px solid rgba(76, 175, 80, 0.36);
  }
  .badge-info {
    background: rgba(33, 150, 243, 0.18);
    color: color-mix(in srgb, var(--info-color, #1565c0) 45%, var(--primary-text-color));
    border: 1px solid rgba(33, 150, 243, 0.36);
  }
  .badge-warn {
    background: rgba(255, 152, 0, 0.2);
    color: color-mix(in srgb, var(--warning-color, #e65100) 45%, var(--primary-text-color));
    border: 1px solid rgba(255, 152, 0, 0.42);
  }
  .badge-danger {
    background: rgba(244, 67, 54, 0.18);
    color: color-mix(in srgb, var(--error-color, #c62828) 45%, var(--primary-text-color));
    border: 1px solid rgba(244, 67, 54, 0.38);
  }
  .calc-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .calc-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  @media (max-width: 760px) {
    .calc-grid {
      grid-template-columns: 1fr;
    }
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    font-size: 0.84rem;
    margin-top: 8px;
  }
  input[type="range"] {
    width: 100%;
    min-height: 28px;
    accent-color: var(--primary-color, #03a9f4);
    margin: 4px 0 2px;
    cursor: pointer;
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 12px 0 8px;
  }
  .metric-tile {
    border-radius: 10px;
    padding: 8px 10px;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .metric-label {
    font-size: 0.74rem;
    color: var(--secondary-text-color);
  }
  .metric-value {
    font-size: 1.05rem;
    font-weight: 700;
    margin-top: 2px;
  }
  .metric-value small {
    font-size: 0.74rem;
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 6px;
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.84rem;
  }
  th,
  td {
    padding: 7px 8px;
    text-align: left;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: nowrap;
  }
  th {
    font-size: 0.78rem;
    color: var(--secondary-text-color);
    font-weight: 600;
  }
  tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .search-input {
    width: 100%;
    box-sizing: border-box;
    padding: 9px 12px;
    margin-bottom: 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    font-size: 0.9rem;
  }
  .chapter-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 10px;
  }
  .chapter-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 8px;
    margin-bottom: 6px;
    font-size: 0.94rem;
  }
  .chapter-head-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .search-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  .search-bar-row .search-input {
    margin-bottom: 0;
    flex: 1;
  }
  .search-count {
    font-size: 0.78rem;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .chapter-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    font-size: 0.76rem;
    font-weight: 700;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .checklist-box {
    margin-top: 16px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 4%, transparent);
  }
  .deviations-box {
    margin-bottom: 14px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 8%, transparent);
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .deviation-tent {
    font-size: 0.86rem;
    font-weight: 700;
    margin-bottom: 4px;
  }
  .card-footer {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
    font-size: 0.78rem;
    color: var(--secondary-text-color);
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .footer-link {
    color: var(--secondary-text-color);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .footer-link:hover {
    color: var(--primary-color, #03a9f4);
  }
  .header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tent-select {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 6px 12px;
    min-height: 36px;
    font-size: 0.82rem;
    font-weight: 600;
  }
  .live-box,
  .live-diag-box {
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
  }
  .live-diag-box {
    margin: 6px 0 8px;
  }
  .live-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 240px));
    gap: 8px;
  }
  @media (max-width: 520px) {
    .live-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .live-chip {
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.08)));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .live-chip-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    font-weight: 600;
  }
  .zone-picker-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .zone-svg {
    flex-shrink: 0;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.06));
    padding: 3px;
  }
  .diag-visual-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    align-items: flex-start;
    margin: 8px 0;
  }
  .symptom-svg-card {
    width: 132px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
  }
  .symptom-svg-caption {
    font-size: 0.7rem;
    line-height: 1.25;
    color: var(--secondary-text-color);
    margin-top: 4px;
  }
  .ai-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 10px;
  }
  .ai-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .ai-chip {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 5px 11px;
    font-size: 0.78rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .ai-chip:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .ai-chip.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    color: var(--primary-color, #03a9f4);
    font-weight: 600;
  }
  .ai-input-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .ai-toolbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-sources-dropdown {
    position: relative;
  }
  .ai-sources-dropdown > summary {
    list-style: none;
  }
  .ai-sources-dropdown > summary::-webkit-details-marker {
    display: none;
  }
  .ai-tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--secondary-text-color);
    border-radius: 8px;
    padding: 5px 10px;
    min-height: 32px;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    box-sizing: border-box;
  }
  .ai-tool-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }
  .ai-tool-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-sources-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 220px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ai-sources-menu-title {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
    margin-bottom: 2px;
  }
  .ai-source-option {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.8rem;
    color: var(--primary-text-color);
    cursor: pointer;
    padding: 2px 0;
  }
  .ai-file-input {
    display: none;
  }
  .ai-photo-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-photo-thumb {
    position: relative;
    width: 64px;
    height: 64px;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
  }
  .ai-photo-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ai-photo-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 0.85rem;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .ai-result-box {
    margin-top: 10px;
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.06)));
  }
  .ai-md {
    font-size: 0.86rem;
    line-height: 1.5;
    color: var(--primary-text-color);
  }
  .ai-md > :first-child {
    margin-top: 0;
  }
  .ai-md > :last-child {
    margin-bottom: 0;
  }
  .ai-md h3,
  .ai-md h4 {
    margin: 12px 0 6px;
    font-size: 0.92rem;
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .ai-md h4 {
    font-size: 0.87rem;
  }
  .ai-md p {
    margin: 6px 0;
  }
  .ai-md ul,
  .ai-md ol {
    margin: 6px 0;
    padding-left: 20px;
  }
  .ai-md li {
    margin: 3px 0;
  }
  .ai-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.82em;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
  }
  .ai-md-code {
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: 6px;
    overflow-x: auto;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
  }
  .ai-md-code code {
    padding: 0;
    background: transparent;
  }
  .ai-md blockquote {
    margin: 8px 0;
    padding: 4px 10px;
    border-left: 3px solid var(--primary-color, #03a9f4);
    color: var(--secondary-text-color);
  }
  .ai-md-table-wrap {
    overflow-x: auto;
    margin: 8px 0;
  }
  .ai-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.82rem;
  }
  .ai-md th,
  .ai-md td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: normal;
  }
  .ai-md hr {
    border: none;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    margin: 10px 0;
  }
  .ai-md a {
    color: var(--primary-color, #03a9f4);
  }
  .ai-pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: inherit;
    font-size: 0.84rem;
    line-height: 1.45;
  }
  .setup-report + .setup-report {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .setup-detail-cell {
    white-space: normal;
    min-width: 160px;
  }
  .setup-row-muted td:first-child {
    color: var(--secondary-text-color);
  }
  .setup-rec-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .setup-rec-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-bottom: 12px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: 0.76rem;
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--primary-text-color);
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .setup-imp-cell {
    font-size: 0.78rem;
    font-weight: 600;
  }
  .imp-core {
    color: var(--primary-color, #03a9f4);
  }
  .imp-high {
    color: var(--warning-color, #e68a00);
  }
  .imp-situational {
    color: var(--secondary-text-color);
  }
  .imp-optional {
    color: var(--secondary-text-color);
    opacity: 0.85;
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-row-status {
    display: inline-block;
    margin-left: 6px;
    font-size: 0.76rem;
  }
  .setup-row-ok {
    color: var(--success-color, #2e7d32);
    font-weight: 500;
  }
  .setup-rec-link {
    border: none;
    background: transparent;
    padding: 0;
    margin-left: 6px;
    color: var(--warning-color, #e68a00);
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .setup-download-bar {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
  }
  .setup-download-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .setup-download-select {
    flex: 1 1 180px;
    min-height: 34px;
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    font-size: 0.8rem;
  }
  .setup-download-status {
    margin-top: 6px;
    font-size: 0.76rem;
    color: var(--secondary-text-color);
  }
  .setup-download-status.is-error {
    color: var(--error-color, #d9534f);
  }
  .setup-download-status.is-ok {
    color: var(--success-color, #2e7d32);
  }
  .chart-box {
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .chart-box-compact {
    margin: 10px 0 6px;
    padding: 6px 8px;
  }
  .guide-svg-chart {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-top: 6px;
    font-size: 0.74rem;
    color: var(--secondary-text-color);
    justify-content: center;
  }
  .chart-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .chart-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--swatch);
  }
  .chart-swatch-dot {
    border-radius: 999px;
  }
  .chart-swatch-dashed {
    height: 0;
    width: 14px;
    background: transparent;
    border-top: 2px dashed var(--swatch);
    border-radius: 0;
  }
`;var tr={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},Ut=a=>(...e)=>({_$litDirective$:a,values:e}),Bt=class{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,r){this._$Ct=e,this._$AM=t,this._$Ci=r}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}};var _t=class extends Bt{constructor(e){if(super(e),this.it=f,e.type!==tr.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===f||e==null)return this._t=void 0,this.it=e;if(e===lt)return e;if(typeof e!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;let t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}};_t.directiveName="unsafeHTML",_t.resultType=1;var ct=Ut(_t);var er=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function pe(a){return er[a%er.length]}function dt(a,e,t){return Math.min(t,Math.max(e,a))}function Yr(a){let e=String(a||"").split("/")[0].split("(")[0].trim();return e.length>13?`${e.slice(0,12)}\u2026`:e}function rr({phases:a,metric:e="vpd",lang:t="en",sep:r=".",activePhase:i=null,activeEntries:s=null,live:o=null,liveEntries:n=null,t:c={}}){let l=Array.isArray(a)?a:[];if(l.length===0)return"";let u=640,p=204,d=44,m=16,g=16,k=40,$=u-d-m,A=p-g-k,I=$/l.length,L={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},M=L[e]||L.vpd,H=v=>d+I*(v+.5),S=v=>g+A*(1-(dt(v,M.min,M.max)-M.min)/(M.max-M.min)),at=M.ticks.map(v=>{let C=S(v).toFixed(1);return`
        <line x1="${d}" y1="${C}" x2="${u-m}" y2="${C}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${d-6}" y="${(Number(C)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${y(_(v,r,e==="vpd"?1:0))}</text>
      `}).join(""),R=new Set;if(Array.isArray(s)&&s.length>0)for(let v of s)v?.phase&&R.add(v.phase);else i&&R.add(i);let w=l.map((v,C)=>{if(!R.has(v.phase))return"";let E=(d+I*C+2).toFixed(1),F=Math.max(4,I-4).toFixed(1);return`<rect x="${E}" y="${g}" width="${F}" height="${A}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),x=(v,C,E,F=0,K=10)=>{let U=[],tt=[];for(let T=0;T<l.length;T++){let G=v(l[T]);if(!Array.isArray(G)||G.length<2)continue;let Q=H(T)+F,wt=S(G[1]),kt=S(G[0]);U.push({x:Q,yHi:wt,yLo:kt});let jt=Math.max(3,kt-wt),yr=`${l[T].names?.[t]||l[T].names?.en||l[T].phase}: ${_(G[0],r,M.dec)}\u2013${_(G[1],r,M.dec)} ${M.unit}`;tt.push(`<rect x="${(Q-K/2).toFixed(1)}" y="${wt.toFixed(1)}" width="${K}" height="${jt.toFixed(1)}" rx="3" fill="${C}" stroke="${E}" stroke-width="1.2"><title>${y(yr)}</title></rect>`)}let ot="";if(U.length>=2){let T=U.map(Q=>`${Q.x.toFixed(1)},${Q.yHi.toFixed(1)}`).join(" "),G=[...U].reverse().map(Q=>`${Q.x.toFixed(1)},${Q.yLo.toFixed(1)}`).join(" ");ot=`<polygon points="${T} ${G}" fill="${C}" fill-opacity="0.28" />`}return`${ot}${tt.join("")}`},N="",b=[];if(e==="temp")N+=x(v=>v.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),N+=x(v=>v.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),b=[{color:"rgba(255, 152, 0, 0.85)",label:c.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:c.chart_night_temp||"Night \xB0C"}];else if(e==="rh"){N+=x(C=>C.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let v=l.map((C,E)=>Number.isFinite(C.hard_max_rh_pct)?`${H(E).toFixed(1)},${S(C.hard_max_rh_pct).toFixed(1)}`:null).filter(C=>!!C);v.length>=2&&(N+=`<polyline points="${v.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),b=[{color:"rgba(33, 150, 243, 0.85)",label:c.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:c.chart_rh_cap||"Max RH cap",dashed:!0}]}else e==="dli"?(N+=x(v=>v.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),b=[{color:"rgba(230, 162, 0, 0.92)",label:c.chart_target_band||"Target band"}]):(N+=x(v=>v.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),b=[{color:"rgba(76, 175, 80, 0.88)",label:c.chart_target_band||"Target band"}]);let z="",D=[];if(Array.isArray(n)&&n.length>0)n.forEach((v,C)=>{let E=v?.phase?l.findIndex(K=>K.phase===v.phase):-1,F=v?.live?.[M.key];E>=0&&typeof F=="number"&&Number.isFinite(F)&&D.push({name:v.name||c.chart_live_marker||"Live",phaseIdx:E,val:F,color:pe(C)})});else{let v=i?l.findIndex(E=>E.phase===i):-1,C=o?.[M.key];v>=0&&typeof C=="number"&&Number.isFinite(C)&&D.push({name:o?.tentName||c.chart_live_marker||"Live",phaseIdx:v,val:C,color:pe(0)})}let O=new Map;for(let v of D){let C=O.get(v.phaseIdx)||[];C.push(v),O.set(v.phaseIdx,C)}for(let v of O.values()){let C=Math.min(16,(I-10)/Math.max(1,v.length));v.forEach((E,F)=>{let K=(F-(v.length-1)/2)*C,U=H(E.phaseIdx)+K,tt=S(E.val),ot=`${_(E.val,r,M.dec)} ${M.unit}`,G=tt<g+22||v.length>1&&F%2===1?Math.min(g+A-4,tt+16):Math.max(g+10,tt-10);z+=`
        <g>
          <title>${y(E.name)}: ${y(ot)}</title>
          <circle cx="${U.toFixed(1)}" cy="${tt.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${E.color}" stroke-width="2.5" />
          <circle cx="${U.toFixed(1)}" cy="${tt.toFixed(1)}" r="2.6" fill="${E.color}" />
          <text x="${U.toFixed(1)}" y="${G.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(ot)}</text>
        </g>
      `,b.push({color:E.color,label:E.name,dot:!0})})}let Y=l.map((v,C)=>{let E=v.names?.[t]||v.names?.en||v.phase,F=Yr(E),K=R.has(v.phase);return`<text x="${H(C).toFixed(1)}" y="${p-22}" text-anchor="middle" font-size="10" font-weight="${K?"700":"500"}" fill="${K?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${y(E)}</title>${y(F)}</text>`}).join(""),J=b.map(v=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${v.dot?"chart-swatch-dot":""} ${v.dashed?"chart-swatch-dashed":""}" style="--swatch: ${v.color};"></span>
          ${y(v.label)}
        </span>
      `).join(""),j=`${c.chart_phase_title||"Phase targets"} (${M.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${u} ${p}" role="img" aria-label="${y(j)}">
        ${at}
        ${w}
        ${N}
        ${z}
        ${Y}
        <text x="${d}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${y(M.unit)}</text>
      </svg>
      <div class="chart-legend">${J}</div>
    </div>
  `}function ir({airTemp:a,rh:e,leafOffset:t,sep:r=".",live:i=null,tentName:s=null,t:o={}}){let S=12.363636363636363,at=(T,G)=>T<.4||G<2?"rgba(244, 67, 54, 0.34)":T<=.8?"rgba(33, 150, 243, 0.32)":T<=1.2?"rgba(76, 175, 80, 0.36)":T<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",R="";for(let T=0;T<11;T++){let G=85-(T+.5)*5;for(let Q=0;Q<10;Q++){let wt=14+(Q+.5)*2,kt=yt(wt,G,t),jt=(36+Q*31.4).toFixed(1),ve=(12+T*S).toFixed(1);R+=`<rect x="${jt}" y="${ve}" width="${(31.4+.4).toFixed(1)}" height="${(S+.4).toFixed(1)}" fill="${at(kt.leafVpd,kt.spreadC)}" />`}}let w=T=>36+(dt(T,14,34)-14)/20*314,x=T=>12+(1-(dt(T,30,85)-30)/55)*136,N=[14,18,22,26,30,34].map(T=>`<text x="${w(T).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${T}\xB0</text>`).join(""),b=[30,50,70,85].map(T=>`<text x="31" y="${(x(T)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${T}%</text>`).join(""),z=s||o.chart_live_marker||"Live",D="",O=i?.temp,Y=i?.rh,J=typeof O=="number"&&Number.isFinite(O)&&typeof Y=="number"&&Number.isFinite(Y);if(J){let T=w(O).toFixed(1),G=x(Y).toFixed(1);D=`<circle cx="${T}" cy="${G}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${y(z)}: ${y(_(O,r,1))} \xB0C / ${y(_(Y,r,0))}%</title></circle>`}let j=w(a),v=x(e),C=yt(a,e,t),E=`${_(C.leafVpd,r,2)} kPa`,F=54,K=j+8+F>350?j-8-F:j+8,U=dt(v-9,14,130),ot=[{color:"rgba(244, 67, 54, 0.55)",label:o.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:o.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:o.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:o.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:o.chart_vpd_high||">1.6"},...J?[{color:"var(--primary-color, #03a9f4)",label:z,dot:!0}]:[]].map(T=>`<span class="chart-legend-item"><span class="chart-swatch ${T.dot?"chart-swatch-dot":""}" style="--swatch: ${T.color};"></span>${y(T.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${y(o.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${R}
        <line x1="${j.toFixed(1)}" y1="12" x2="${j.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${v.toFixed(1)}" x2="350" y2="${v.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${D}
        <circle cx="${j.toFixed(1)}" cy="${v.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${K.toFixed(1)}" y="${U.toFixed(1)}" width="${F}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(K+F/2).toFixed(1)}" y="${(U+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(E)}</text>
        ${N}
        ${b}
      </svg>
      <div class="chart-legend">${ot}</div>
    </div>
  `}function ar({dli:a,targetBand:e=null,liveDli:t=null,tentName:r=null,sep:i=".",t:s={}}){let g=R=>10+dt(R,0,60)/60*340,k=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],$=k.map(R=>{let w=g(R.from),x=g(R.to)-w;return`<rect x="${w.toFixed(1)}" y="24" width="${x.toFixed(1)}" height="16" fill="${R.color}" />`}).join(""),A="";if(Array.isArray(e)&&e.length>=2){let R=g(e[0]),w=g(e[1]);A=`<rect x="${R.toFixed(1)}" y="22" width="${Math.max(4,w-R).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let I=r||s.chart_live_marker||"Live",L="",M=typeof t=="number"&&Number.isFinite(t);M&&(L=`<circle cx="${g(t).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${y(I)}: ${y(_(t,i,1))} mol/m\xB2/d</title></circle>`);let H=g(a),S=`${_(a,i,1)} mol/m\xB2/d`,at=M?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${y(I)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${y(s.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${$}</g>
        ${k.map(R=>`<text x="${((g(R.from)+g(R.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${R.label}</text>`).join("")}
        ${A}
        ${L}
        <line x1="${H.toFixed(1)}" y1="19" x2="${H.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${H.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${dt(H,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${y(S)}</text>
      </svg>
      ${at}
    </div>
  `}function sr({dayRh:a,nightRh:e,tentAh:t,roomAh:r,sep:i=".",t:s={}}){let p=S=>82-dt(S,0,100)/100*64,d=e>=75?"rgba(244, 67, 54, 0.72)":e>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",m=p(70),g=Math.max(20,t*1.15,r*1.15),k=S=>82-dt(S,0,g)/g*64,$=t-r,A=$>=1?"rgba(76, 175, 80, 0.72)":$>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",I=Math.max(2,82-p(a)),L=Math.max(2,82-p(e)),M=Math.max(2,82-k(t)),H=Math.max(2,82-k(r));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${y(s.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${y(s.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${m.toFixed(1)}" x2="164" y2="${m.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(m-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${p(a).toFixed(1)}" width="36" height="${I.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(p(a)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(_(a,i,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_day_short||"Day")}</text>
        <rect x="98" y="${p(e).toFixed(1)}" width="36" height="${L.toFixed(1)}" rx="4" fill="${d}" />
        <text x="116" y="${(p(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(_(e,i,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${y(s.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${k(t).toFixed(1)}" width="36" height="${M.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(k(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(_(t,i,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${k(r).toFixed(1)}" width="36" height="${H.toFixed(1)}" rx="4" fill="${A}" />
        <text x="296" y="${(k(r)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(_(r,i,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function or({substrates:a,lang:e="en",sep:t=".",activeSub:r=null,activeEntries:i=null,liveZones:s=null,t:o={}}){let n=Array.isArray(a)?a:[];if(n.length===0)return"";let c=640,l=30,u=152,p=20,d=14,m=24,g=d+n.length*l+m,k=c-u-p,$=w=>u+dt(w,0,100)/100*k,A=new Set;if(Array.isArray(i)&&i.length>0){for(let w of i)if(Array.isArray(w?.substrates))for(let x of w.substrates)A.add(x)}else r&&A.add(r);let I=Array.isArray(s)?s:[],L=[0,25,50,75,100].map(w=>{let x=$(w).toFixed(1);return`
        <line x1="${x}" y1="${d}" x2="${x}" y2="${g-m}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${x}" y="${g-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${w}%</text>
      `}).join(""),M=[],H=0,S=n.map((w,x)=>{let N=d+x*l,b=A.has(w.substrate),z=w.names?.[e]||w.names?.en||w.substrate,D=Array.isArray(w.veg_vwc_pct)?w.veg_vwc_pct:[0,0],O=Array.isArray(w.flower_vwc_pct)?w.flower_vwc_pct:[0,0],Y=$(D[0]),J=Math.max(4,$(D[1])-Y),j=$(O[0]),v=Math.max(4,$(O[1])-j),C=I.filter(F=>F.substrate===w.substrate&&typeof F.vwc=="number"&&Number.isFinite(F.vwc)),E=C.map((F,K)=>{let U=pe(H++),tt=F.label||F.name||o.chart_live_marker||"Live";M.push({color:U,label:tt,dot:!0});let ot=$(F.vwc).toFixed(1),T=C.length>1?(K-(C.length-1)/2)*5:0,G=(N+l/2+T).toFixed(1);return`<circle cx="${ot}" cy="${G}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${U}" stroke-width="2.2"><title>${y(tt)}: ${y(_(F.vwc,t,1))}% VWC</title></circle>`}).join("");return`
        ${b?`<rect x="2" y="${N+2}" width="${c-4}" height="${l-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${u-8}" y="${N+18}" text-anchor="end" font-size="10.5" font-weight="${b?"700":"500"}" fill="${b?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${y(z)}</text>
        <rect x="${Y.toFixed(1)}" y="${N+6}" width="${J.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${y(o.chart_vwc_veg||"Veg VWC")}: ${y(_(D[0],t))}\u2013${y(_(D[1],t))}%</title></rect>
        <rect x="${j.toFixed(1)}" y="${N+16}" width="${v.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${y(o.chart_vwc_flower||"Flower VWC")}: ${y(_(O[0],t))}\u2013${y(_(O[1],t))}%</title></rect>
        ${E}
      `}).join(""),R=[{color:"rgba(76, 175, 80, 0.72)",label:o.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:o.chart_vwc_flower||"Flower VWC"},...M].map(w=>`<span class="chart-legend-item"><span class="chart-swatch ${w.dot?"chart-swatch-dot":""}" style="--swatch: ${w.color};"></span>${y(w.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${c} ${g}" role="img" aria-label="${y(o.chart_vwc_title||"Substrate VWC corridors")}">
        ${L}
        ${S}
      </svg>
      <div class="chart-legend">${R}</div>
    </div>
  `}function nr({loc:a,inputs:e,activeCtx:t,hasLive:r,calcDirty:i,live:s,callbacks:o}){let n=a.ui,c=Ze(e,a,t),{sep:l,isRev:u,metrics:p,mix:d}=c,m=t?.name||null,g=ar({dli:c.dli,targetBand:t?.targets?.dli,liveDli:s?.dli,tentName:m,sep:l,t:n}),k=ir({airTemp:e.airTemp,rh:e.rh,leafOffset:e.leafOffset,sep:l,live:s,tentName:m,t:n}),$=sr({dayRh:e.rh,nightRh:c.nightRh,tentAh:c.tentAh,roomAh:c.roomAh,sep:l,t:n}),A=L=>M=>{let H=M.target;if(!H)return;let S=Number(H.value);Number.isFinite(S)&&o.onSliderInput(L,S)},I=t?.name?` (${t.name})`:"";return h`
    <div data-calc-toolbar>
      ${r&&i?h`
            <div class="calc-toolbar">
              <button
                type="button"
                class="mini-btn"
                id="btn-reset-live"
                @click=${()=>o.onResetLive()}
              >
                ↺ ${n.calc_reset_live||"Reset to live values"}${I}
              </button>
            </div>
          `:f}
    </div>
    <div class="calc-grid">
      <div class="panel-card">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${n.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${u?"":"active"}"
              aria-pressed=${u?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>o.onSelectDliMode("ppfd_to_dli")}
            >
              ${n.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${u?"active":""}"
              aria-pressed=${u?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>o.onSelectDliMode("dli_to_ppfd")}
            >
              ${n.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="preset-row">
          ${[12,18,20].map(L=>{let M=L===12?n.calc_preset_12:L===18?n.calc_preset_18:n.calc_preset_20;return h`
              <button
                type="button"
                class="mini-btn ${e.hours===L?"active":""}"
                aria-pressed=${e.hours===L?"true":"false"}
                data-hours=${L}
                @click=${()=>o.onSelectHoursPreset(L)}
              >
                ${M}
              </button>
            `})}
        </div>
        ${u?h`
              <label class="slider-row" for="in-target-dli">
                <span>${n.calc_target_dli}</span>
                <strong id="out-target-dli">
                  ${_(e.targetDli,l,0)} mol/m²/d
                </strong>
              </label>
              <input
                id="in-target-dli"
                type="range"
                min="10"
                max="60"
                step="1"
                .value=${String(e.targetDli)}
                @input=${A("targetDli")}
              />
            `:h`
              <label class="slider-row" for="in-ppfd">
                <span>${n.calc_ppfd}</span>
                <strong id="out-ppfd">${e.ppfd}</strong>
              </label>
              <input
                id="in-ppfd"
                type="range"
                min="100"
                max="1400"
                step="10"
                .value=${String(e.ppfd)}
                @input=${A("ppfd")}
              />
            `}
        <label class="slider-row" for="in-hours">
          <span>${n.calc_hours}</span>
          <strong id="out-hours">${_(e.hours,l)} h</strong>
        </label>
        <input
          id="in-hours"
          type="range"
          min="6"
          max="24"
          step="1"
          .value=${String(e.hours)}
          @input=${A("hours")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${u?n.calc_req_ppfd:n.calc_dli_out}</div>
            <div class="metric-value" id="out-dli">
              ${u?h`${c.effPpfd} <small>µmol/m²/s</small>`:h`${_(c.dli,l,1)} <small>mol/m²/d</small>`}
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_lux_est}</div>
            <div class="metric-value" id="out-lux">${c.luxStr} <small>lx</small></div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-dli-badge" class="badge ${c.dliState.cls}">
            ${c.dliState.text}
          </span>
          ${c.dliTentBadge?h`<span id="out-dli-tent-badge" class="badge ${c.dliTentBadge.cls}">
                ${c.dliTentBadge.text}
              </span>`:f}
        </div>
        <div data-chart-slot="dli">${ct(g)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_vpd_title}</div>
        <label class="slider-row" for="in-air-temp">
          <span>${n.calc_air_temp}</span>
          <strong id="out-air-temp">${_(e.airTemp,l,1)} °C</strong>
        </label>
        <input
          id="in-air-temp"
          type="range"
          min="14"
          max="34"
          step="0.5"
          .value=${String(e.airTemp)}
          @input=${A("airTemp")}
        />
        <label class="slider-row" for="in-rh">
          <span>${n.calc_rh}</span>
          <strong id="out-rh">${e.rh}%</strong>
        </label>
        <input
          id="in-rh"
          type="range"
          min="30"
          max="85"
          step="1"
          .value=${String(e.rh)}
          @input=${A("rh")}
        />
        <label class="slider-row" for="in-leaf-offset">
          <span>${n.calc_leaf_offset}</span>
          <strong id="out-leaf-offset">
            ${e.leafOffset>0?"+":""}${_(e.leafOffset,l,1)} °C
          </strong>
        </label>
        <input
          id="in-leaf-offset"
          type="range"
          min="-3"
          max="1"
          step="0.5"
          .value=${String(e.leafOffset)}
          @input=${A("leafOffset")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_vpd}</div>
            <div class="metric-value" id="out-vpd">
              ${_(p.leafVpd,l,2)} <small>kPa</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_temp}</div>
            <div class="metric-value" id="out-leaf-temp">
              ${_(p.leafTempC,l,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dew_point}</div>
            <div class="metric-value" id="out-dp">
              ${_(p.dewPointC,l,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dp_spread}</div>
            <div class="metric-value" id="out-spread">
              ${_(p.spreadC,l,1)} <small>°C</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-vpd-badge" class="badge ${c.vpdState.cls}">
            ${c.vpdState.text}
          </span>
          <span id="out-mold-badge" class="badge ${c.moldState.cls}">
            ${c.moldState.text}
          </span>
          ${c.vpdTentBadge?h`<span id="out-vpd-tent-badge" class="badge ${c.vpdTentBadge.cls}">
                ${c.vpdTentBadge.text}
              </span>`:f}
        </div>
        <div data-chart-slot="vpd">${ct(k)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_night_title}</div>
        <label class="slider-row" for="in-night-temp">
          <span>${n.calc_night_temp}</span>
          <strong id="out-night-temp">${_(e.nightTemp,l,1)} °C</strong>
        </label>
        <input
          id="in-night-temp"
          type="range"
          min="14"
          max="26"
          step="0.5"
          .value=${String(e.nightTemp)}
          @input=${A("nightTemp")}
        />
        <label class="slider-row" for="in-room-temp">
          <span>${n.calc_room_temp}</span>
          <strong id="out-room-temp">${_(e.roomTemp,l,1)} °C</strong>
        </label>
        <input
          id="in-room-temp"
          type="range"
          min="12"
          max="30"
          step="0.5"
          .value=${String(e.roomTemp)}
          @input=${A("roomTemp")}
        />
        <label class="slider-row" for="in-room-rh">
          <span>${n.calc_room_rh}</span>
          <strong id="out-room-rh">${e.roomRh}%</strong>
        </label>
        <input
          id="in-room-rh"
          type="range"
          min="25"
          max="85"
          step="1"
          .value=${String(e.roomRh)}
          @input=${A("roomRh")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_night_rh_out}</div>
            <div class="metric-value" id="out-night-rh">
              ${_(c.nightRh,l,1)} <small>%</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_delta_ah}</div>
            <div class="metric-value" id="out-delta-ah">
              ${c.deltaAh>=0?"+":""}${_(c.deltaAh,l,1)}
              <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tent_ah}</div>
            <div class="metric-value" id="out-tent-ah">
              ${_(c.tentAh,l,1)} <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_room_ah}</div>
            <div class="metric-value" id="out-room-ah">
              ${_(c.roomAh,l,1)} <small>g/m³</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-night-badge" class="badge ${c.nightState.cls}">
            ${c.nightState.text}
          </span>
          <span id="out-intake-badge" class="badge ${c.intakeState.cls}">
            ${c.intakeState.text}
          </span>
        </div>
        <div data-chart-slot="night">${ct($)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_ec_title}</div>
        <label class="slider-row" for="in-ec">
          <span>${n.calc_ec_in}</span>
          <strong id="out-ec">${_(e.ecVal,l,2)} mS/cm</strong>
        </label>
        <input
          id="in-ec"
          type="range"
          min="0"
          max="3.2"
          step="0.05"
          .value=${String(e.ecVal)}
          @input=${A("ecVal")}
        />
        <div
          class="metric-grid"
          style="grid-template-columns: repeat(3, minmax(0, 1fr));"
        >
          <div class="metric-tile">
            <div class="metric-label">PPM 500</div>
            <div class="metric-value" id="out-ppm-500">${c.ppm500}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">PPM 640</div>
            <div class="metric-value" id="out-ppm-640">${c.ppm640}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">PPM 700</div>
            <div class="metric-value" id="out-ppm-700">${c.ppm700}</div>
          </div>
        </div>
        <label class="slider-row" for="in-tap-ec">
          <span>${n.calc_tap_ec}</span>
          <strong id="out-tap-ec">${_(e.tapEc,l,2)} mS/cm</strong>
        </label>
        <input
          id="in-tap-ec"
          type="range"
          min="0.1"
          max="1.5"
          step="0.05"
          .value=${String(e.tapEc)}
          @input=${A("tapEc")}
        />
        <label class="slider-row" for="in-base-ec">
          <span>${n.calc_base_ec}</span>
          <strong id="out-base-ec">${_(e.baseEc,l,2)} mS/cm</strong>
        </label>
        <input
          id="in-base-ec"
          type="range"
          min="0.05"
          max="0.8"
          step="0.05"
          .value=${String(e.baseEc)}
          @input=${A("baseEc")}
        />
        <label class="slider-row" for="in-mix-l">
          <span>${n.calc_volume_l}</span>
          <strong id="out-mix-l">${e.mixLiters} L</strong>
        </label>
        <input
          id="in-mix-l"
          type="range"
          min="1"
          max="100"
          step="1"
          .value=${String(e.mixLiters)}
          @input=${A("mixLiters")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tap_out}</div>
            <div class="metric-value" id="out-tap-l">
              ${_(d.tapL,l,1)} <small>L</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_ro_out}</div>
            <div class="metric-value" id="out-ro-l">
              ${_(d.roL,l,1)} <small>L</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-mix-badge" class="badge badge-ok">${c.mixNote}</span>
        </div>
      </div>
    </div>
  `}function Qr({loc:a,handbookMode:e,search:t}){let r=t.trim().toLowerCase();if(e==="glossary"){let o=Array.isArray(a.glossary)?a.glossary:[];return{matched:(r?o.filter(c=>[c.term,c.def,c.cat].join(" ").toLowerCase().includes(r)):o).length,total:o.length}}let i=Array.isArray(a.chapters)?a.chapters:[];return{matched:(r?i.filter(o=>[o.num,o.title,o.keywords||"",...o.points||[]].join(" ").toLowerCase().includes(r)):i).length,total:i.length}}function lr({loc:a,handbookMode:e,search:t,docsUrl:r,callbacks:i}){let s=a.ui,o=e==="glossary",n=o?s.glossary_search_placeholder:s.search_placeholder,c=a.glossary_file||"glossary.md",l=t.trim().toLowerCase(),u=Qr({loc:a,handbookMode:e,search:t}),p;if(o){let m=(Array.isArray(a.glossary)?a.glossary:[]).filter(g=>l?[g.term,g.def,g.cat].join(" ").toLowerCase().includes(l):!0);p=m.length>0?m.map(g=>h`
              <div class="chapter-card">
                <div class="chapter-head">
                  <strong>${g.term}</strong>
                  <span class="badge badge-soft">${g.cat}</span>
                </div>
                <p class="hint" style="margin: 4px 0 6px;">${g.def}</p>
                <a
                  class="link-btn"
                  href=${r(g.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):h`<p class="hint">${s.no_glossary_matches}</p>`}else{let m=(Array.isArray(a.chapters)?a.chapters:[]).filter(g=>l?[g.num,g.title,g.keywords||"",...g.points||[]].join(" ").toLowerCase().includes(l):!0);p=m.length>0?m.map(g=>h`
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${g.num}</span>
                    <strong>${g.title}</strong>
                  </span>
                </div>
                <ul class="clean-list">
                  ${(g.points||[]).map(k=>h`<li>${k}</li>`)}
                </ul>
                <a
                  class="link-btn"
                  href=${r(g.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):h`<p class="hint">${s.no_matches}</p>`}return h`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${o?"":"active"}"
          aria-pressed=${o?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>i.onSelectHandbookMode("chapters")}
        >
          ${s.hb_chapters}
        </button>
        <button
          type="button"
          class="pill ${o?"active":""}"
          aria-pressed=${o?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>i.onSelectHandbookMode("glossary")}
        >
          ${s.hb_glossary}
        </button>
      </div>
      <div class="search-bar-row">
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label=${n}
          placeholder=${n}
          .value=${t}
          @input=${d=>{let m=d.target;m&&i.onSearchInput(m.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${u.matched} / ${u.total}
        </span>
      </div>
      <div class="chapter-grid" data-search-results>${p}</div>
      ${o?h`
            <p class="hint" style="margin-top: 10px;">
              <a
                class="link-btn"
                href=${r(c)}
                target="_blank"
                rel="noopener noreferrer"
                >${s.open_glossary} ↗</a
              >
            </p>
          `:f}
    </div>
  `}var Et=class extends _t{};Et.directiveName="unsafeSVG",Et.resultType=2;var he=Ut(Et);var Xr=/^https?:\/\/[^\s<>"']+$/i;function ft(a){let e=y(a),t=[],i=e.replace(/`([^`\n]+)`/g,(s,o)=>{let n=t.length;return t.push(`<code>${o}</code>`),`\0CODE${n}\0`}).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(s,o,n)=>{let c=n.replace(/&amp;/g,"&");return Xr.test(c)?`<a href="${y(c)}" target="_blank" rel="noopener noreferrer">${o}</a>`:o});return i=i.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),i=i.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),i=i.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>"),i.replace(/\u0000CODE(\d+)\u0000/g,(s,o)=>{let n=Number(o);return t[n]??""})}function ue(a){return a.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(t=>t.trim())}function cr(a){let e=ue(a);return e.length>=2&&e.every(t=>/^:?-{3,}:?$/.test(t))}function dr(a){let e=String(a||"").replace(/\r\n?/g,`
`).trim();if(!e)return"";let t=e.split(`
`),r=[],i=0;for(;i<t.length;){let s=t[i],o=s.trim();if(!o){i+=1;continue}if(/^```/.test(o)){let l=[];for(i+=1;i<t.length&&!/^```/.test(t[i].trim());)l.push(t[i]),i+=1;i<t.length&&(i+=1),r.push(`<pre class="ai-md-code"><code>${y(l.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(o)){r.push("<hr>"),i+=1;continue}let n=/^(#{1,6})\s+(.+?)\s*#*$/.exec(o);if(n){let u=n[1].length<=2?"h3":"h4";r.push(`<${u}>${ft(n[2])}</${u}>`),i+=1;continue}if(o.includes("|")&&i+1<t.length&&cr(t[i+1])){let l=ue(s);i+=2;let u=[];for(;i<t.length&&t[i].trim()!==""&&t[i].includes("|");)u.push(ue(t[i])),i+=1;let p=`<thead><tr>${l.map(m=>`<th>${ft(m)}</th>`).join("")}</tr></thead>`,d=u.length?`<tbody>${u.map(m=>`<tr>${l.map((g,k)=>`<td>${ft(m[k]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";r.push(`<div class="ai-md-table-wrap"><table>${p}${d}</table></div>`);continue}if(/^>\s?/.test(o)){let l=[];for(;i<t.length&&/^>\s?/.test(t[i].trim());)l.push(t[i].trim().replace(/^>\s?/,"")),i+=1;r.push(`<blockquote>${l.map(u=>ft(u)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(o)){let l=[];for(;i<t.length&&/^[-*•]\s+/.test(t[i].trim());)l.push(`<li>${ft(t[i].trim().replace(/^[-*•]\s+/,""))}</li>`),i+=1;r.push(`<ul>${l.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(o)){let l=[];for(;i<t.length&&/^\d+[.)]\s+/.test(t[i].trim());)l.push(`<li>${ft(t[i].trim().replace(/^\d+[.)]\s+/,""))}</li>`),i+=1;r.push(`<ol>${l.join("")}</ol>`);continue}let c=[];for(;i<t.length&&t[i].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(t[i].trim())&&!(t[i].includes("|")&&i+1<t.length&&cr(t[i+1]));)c.push(ft(t[i].trim())),i+=1;c.length&&r.push(`<p>${c.join("<br>")}</p>`)}return r.join(`
`)}var Jr=["M60 76 C53 56 54 32 60 14 C66 32 67 56 60 76 Z","M58 76 C42 62 31 44 26 26 C40 38 51 54 58 76 Z","M62 76 C78 62 89 44 94 26 C80 38 69 54 62 76 Z","M57 77 C39 74 23 64 14 52 C28 56 44 64 57 77 Z","M63 77 C81 74 97 64 106 52 C92 56 76 64 63 77 Z"],ti=["M60 76 L60 18","M58 75 L30 30","M62 75 L90 30","M57 76 L19 54","M63 76 L101 54"];function W(a,e,t,r,i=""){let s=Jr.map(n=>`<path d="${n}" fill="${a}" stroke="${e}" stroke-width="1.5" stroke-linejoin="round"/>`).join(""),o=ti.map(n=>`<path d="${n}" stroke="${t}" stroke-width="${r}" stroke-linecap="round" fill="none"/>`).join("");return`${s}${o}<path d="M60 76 L60 92" stroke="${e}" stroke-width="2.2" stroke-linecap="round"/>${i}`}function pr(a){let e="#2e9e5b",t="#7b8d81",r=a==="lower"||a==="whole"?e:t,i=a==="upper"||a==="whole"?e:t;return`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      <rect x="13" y="51" width="22" height="10" rx="2" fill="none" stroke="${t}" stroke-width="1.6"/>
      <path d="M24 51 L24 14" stroke="${a==="whole"?e:t}" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="24" cy="11" rx="5" ry="7" fill="${a==="flowers"||a==="whole"?"#d99b26":t}" opacity="0.9"/>
      <path d="M24 23 C14 19 9 20 7 24 C13 26 19 26 24 23 Z" fill="${i}"/>
      <path d="M24 23 C34 19 39 20 41 24 C35 26 29 26 24 23 Z" fill="${i}"/>
      <path d="M24 38 C12 34 7 37 5 42 C12 43 19 42 24 38 Z" fill="${r}"/>
      <path d="M24 38 C36 34 41 37 43 42 C36 43 29 42 24 38 Z" fill="${r}"/>
      ${a==="pests"?'<circle cx="28" cy="36" r="11" fill="none" stroke="#d9534f" stroke-width="1.6" stroke-dasharray="3 2"/><circle cx="33" cy="32" r="1.7" fill="#d9534f"/><circle cx="25" cy="39" r="1.5" fill="#d9534f"/>':""}
    </svg>
  `}function hr(a){let e="";switch(a){case"n_def":e=W("#d9d157","#8f8a2c","#b8b03e",1.2);break;case"mg_def":e=W("#e6c949","#2c6b36","#1f6a30",2.2);break;case"k_def":e=W("#4c9a57","#a84a1e","#2d6b37",1.2,'<path d="M60 14 C65 24 66 36 64 48 M26 26 C34 34 41 44 46 54 M94 26 C86 34 79 44 74 54 M14 52 C24 56 34 61 42 66 M106 52 C96 56 86 61 78 66" stroke="#c85c22" stroke-width="3.2" stroke-linecap="round" fill="none"/>');break;case"p_def":e=W("#2a5c4d","#1a3c32","#1d4237",1.2,'<ellipse cx="58" cy="40" rx="5" ry="7" fill="#7c4b7d" opacity="0.82"/><ellipse cx="42" cy="52" rx="4.5" ry="3.5" fill="#8b5536" opacity="0.82"/><ellipse cx="76" cy="49" rx="5" ry="3.5" fill="#7c4b7d" opacity="0.8"/>');break;case"ca_def":e=W("#489652","#275d30","#2e6d38",1.2,'<circle cx="57" cy="34" r="3" fill="#9c421d"/><circle cx="63" cy="46" r="2.6" fill="#8c3917"/><circle cx="43" cy="47" r="2.8" fill="#a44820"/><circle cx="77" cy="42" r="2.5" fill="#9c421d"/><circle cx="31" cy="60" r="2.4" fill="#8c3917"/><circle cx="88" cy="58" r="2.3" fill="#9c421d"/>');break;case"fe_lock":e=W("#f2e04b","#1e6e2f","#186b2b",2.3);break;case"s_def":e=W("#cde368","#7e9b2f","#a9c44b",1.1);break;case"ph_fluct":e=W("#589956","#326334","#2e6334",1.2,'<path d="M56 26 Q64 31 61 42 Q54 37 56 26 Z" fill="#d9a52e" opacity="0.88"/><circle cx="44" cy="45" r="4" fill="#9c4b23" opacity="0.85"/><path d="M72 44 Q83 41 81 52 Q71 53 72 44 Z" fill="#d9a52e" opacity="0.85"/><circle cx="63" cy="54" r="3.2" fill="#8a3e1c" opacity="0.85"/>');break;case"ec_burn":e=W("#43944e","#245c2c","#2b6b34",1.2,'<path d="M58 20 L60 13 L62 20 Z M25 25 L31 32 L27 33 Z M95 25 L89 32 L93 33 Z M13 51 L21 55 L19 58 Z M107 51 L99 55 L101 58 Z" fill="#7d3414"/>');break;case"pm":e=W("#468f50","#25592d","#2b6935",1.2,'<ellipse cx="59" cy="36" rx="7" ry="5" fill="#f3f5f3" opacity="0.9"/><ellipse cx="44" cy="50" rx="6" ry="4" fill="#eef2ee" opacity="0.88"/><ellipse cx="77" cy="47" rx="6.5" ry="4" fill="#f3f5f3" opacity="0.88"/><circle cx="59" cy="36" r="2" fill="#d4ddd4"/>');break;case"mites":e=W("#4a9152","#275c2e","#2e6a36",1.1,'<g fill="#f5e373"><circle cx="57" cy="30" r="1.2"/><circle cx="62" cy="34" r="1.2"/><circle cx="59" cy="42" r="1.2"/><circle cx="45" cy="46" r="1.2"/><circle cx="49" cy="51" r="1.2"/><circle cx="74" cy="45" r="1.2"/><circle cx="78" cy="50" r="1.2"/><circle cx="34" cy="58" r="1.2"/></g><path d="M48 64 L72 64 M51 60 L69 68 M69 60 L51 68" stroke="#e4ece6" stroke-width="0.9" opacity="0.85"/>');break;case"thrips":e=W("#469150","#24582b","#2c6834",1.1,'<path d="M56 30 Q62 35 58 44 Q64 48 60 55 M38 46 Q46 50 49 57 M76 42 Q81 48 74 56" stroke="#dde6ec" stroke-width="3.2" stroke-linecap="round" fill="none" opacity="0.9"/><g fill="#1d2224"><circle cx="59" cy="36" r="1.1"/><circle cx="61" cy="48" r="1.1"/><circle cx="44" cy="51" r="1.1"/><circle cx="77" cy="49" r="1.1"/></g>');break;case"aphids":e=W("#4b9453","#275c2e","#2e6a36",1.1,'<g fill="#b5e048" stroke="#3e6b1e" stroke-width="0.8"><ellipse cx="59" cy="64" rx="2.6" ry="3.5"/><ellipse cx="64" cy="68" rx="2.4" ry="3.2"/><ellipse cx="55" cy="70" rx="2.4" ry="3.2"/><ellipse cx="61" cy="57" rx="2.2" ry="3"/></g><circle cx="74" cy="54" r="2.2" fill="#e6f2ff" opacity="0.85"/>');break;case"whiteflies":e=W("#489151","#275c2e","#2e6a36",1.1,'<g fill="#ffffff" stroke="#8a9ba8" stroke-width="0.8"><path d="M84 22 L92 17 L90 25 Z M84 22 L92 27 L90 19 Z"/><path d="M26 24 L18 19 L20 27 Z M26 24 L18 29 L20 21 Z"/><path d="M96 42 L104 38 L102 46 Z"/></g>');break;case"broad_mites":e='<path d="M56 78 C46 58 48 34 61 18 C67 34 73 48 64 78 Z" fill="#3a8a49" stroke="#1e592a" stroke-width="1.6"/><path d="M55 74 C36 68 25 52 33 42 C41 48 49 58 55 74 Z" fill="#469955" stroke="#1e592a" stroke-width="1.5"/><circle cx="78" cy="34" r="14" fill="#edf4ef" stroke="#2c6b36" stroke-width="2"/><line x1="88" y1="44" x2="100" y2="56" stroke="#2c6b36" stroke-width="3.2" stroke-linecap="round"/><text x="78" y="38" text-anchor="middle" font-size="10" font-weight="700" fill="#1e592a">60\xD7</text>';break;case"light_stress":e='<path d="M60 88 L60 54" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M60 58 C42 64 26 52 20 34 C32 48 46 52 60 50 Z" fill="#529e5a" stroke="#265c2d" stroke-width="1.6"/><path d="M60 58 C78 64 94 52 100 34 C88 48 74 52 60 50 Z" fill="#e6e68a" stroke="#8a8224" stroke-width="1.6"/><g stroke="#f0b429" stroke-width="2" stroke-linecap="round"><line x1="42" y1="12" x2="46" y2="24"/><line x1="60" y1="8" x2="60" y2="22"/><line x1="78" y1="12" x2="74" y2="24"/></g>';break;case"n_tox":e='<path d="M60 88 L60 40" stroke="#174723" stroke-width="3" stroke-linecap="round"/><path d="M60 46 C44 40 24 44 20 68 C27 56 42 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/><path d="M60 46 C76 40 96 44 100 68 C93 56 78 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/>';break;case"wind_burn":e='<path d="M64 88 L64 36" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M64 46 C82 40 96 42 102 48 C90 52 78 52 64 52 Z" fill="#4c9956" stroke="#265c2d" stroke-width="1.5"/><path d="M64 46 C48 40 38 52 44 68 C48 56 54 54 64 54 Z" fill="#3a7c43" stroke="#1d4d24" stroke-width="1.6"/><g stroke="#3498db" stroke-width="2" stroke-linecap="round" fill="none"><path d="M10 38 H32 L27 33"/><path d="M8 50 H30 L25 45"/><path d="M12 62 H32 L27 57"/></g>';break;case"overwater":e='<rect x="34" y="68" width="52" height="22" rx="4" fill="#3b5f7a" stroke="#244259" stroke-width="1.6"/><path d="M60 68 L60 32" stroke="#2b6b34" stroke-width="3"/><path d="M60 38 C42 28 24 42 26 64 C34 50 46 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M60 38 C78 28 96 42 94 64 C86 50 74 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M44 79 Q52 75 60 79 T76 79" stroke="#8fd3ff" stroke-width="2" fill="none"/>';break;case"underwater":e='<rect x="34" y="68" width="52" height="22" rx="4" fill="#b59268" stroke="#7d5f3c" stroke-width="1.6"/><path d="M60 68 L60 34" stroke="#5b8248" stroke-width="2.4"/><path d="M60 40 C48 46 38 56 34 66 C42 58 50 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M60 40 C72 46 82 56 86 66 C78 58 70 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M44 74 L50 82 L56 76 M68 74 L74 83" stroke="#6e4f2c" stroke-width="1.3" fill="none"/>';break;case"pythium":e='<rect x="30" y="54" width="60" height="36" rx="4" fill="#5e4736" stroke="#3d2c20" stroke-width="1.6"/><path d="M60 54 L60 22" stroke="#5d854c" stroke-width="2.6"/><path d="M60 28 C44 34 36 44 34 50 C44 44 52 38 60 35 Z" fill="#82ab62"/><path d="M60 28 C76 34 84 44 86 50 C76 44 68 38 60 35 Z" fill="#82ab62"/><path d="M60 56 C52 66 46 76 42 86 M60 56 C58 68 62 78 58 88 M60 56 C68 66 74 74 78 86" stroke="#7a431d" stroke-width="2.8" stroke-linecap="round" fill="none"/>';break;case"damping_off":e='<rect x="26" y="66" width="68" height="24" rx="4" fill="#3f5d70" stroke="#274050" stroke-width="1.6"/><path d="M60 66 L60 58" stroke="#6e3a1c" stroke-width="1.8"/><path d="M60 58 Q74 44 88 48" stroke="#559e58" stroke-width="2.6" fill="none" stroke-linecap="round"/><ellipse cx="90" cy="44" rx="8" ry="4" fill="#6ab86d"/><ellipse cx="92" cy="52" rx="7" ry="3.5" fill="#6ab86d"/>';break;case"botrytis":e='<path d="M60 14 C76 24 82 52 74 78 L46 78 C38 52 44 24 60 14 Z" fill="#4a8c4e" stroke="#255429" stroke-width="1.6"/><ellipse cx="60" cy="48" rx="11" ry="15" fill="#7d6e60" opacity="0.95"/><path d="M74 44 L98 34 L94 42 L76 48 Z" fill="#e5cc4e" stroke="#998422" stroke-width="1.2"/><path d="M60 78 L60 92" stroke="#2b6330" stroke-width="3"/>';break;case"hermie":e='<path d="M60 16 C74 26 78 52 72 76 L48 76 C42 52 46 26 60 16 Z" fill="#468c4d" stroke="#245429" stroke-width="1.6"/><path d="M55 34 Q60 24 64 34" stroke="#f5d536" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M64 46 Q72 38 71 49" stroke="#f5d536" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="48" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/><circle cx="72" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/>';break;case"foxtailing":e='<path d="M60 28 C74 36 78 56 72 78 L48 78 C42 56 46 36 60 28 Z" fill="#488f4f" stroke="#245429" stroke-width="1.6"/><path d="M58 34 L54 14 L62 28 L68 12 L70 34 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.4" stroke-linejoin="round"/><path d="M46 46 L36 30 L50 40 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.3"/><line x1="48" y1="8" x2="72" y2="8" stroke="#f0b429" stroke-width="2.5" stroke-linecap="round"/>';break;case"hlvd":e='<path d="M46 88 L46 46 L72 64" stroke="#6c7d55" stroke-width="2.6" stroke-linecap="round" fill="none"/><circle cx="46" cy="36" r="6" fill="#7ca368"/><circle cx="74" cy="64" r="5" fill="#7ca368"/><rect x="66" y="18" width="38" height="22" rx="6" fill="#edf4ef" stroke="#2c6b36" stroke-width="1.5"/><text x="85" y="33" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1e592a">PCR</text>';break;case"gnats":e='<rect x="20" y="62" width="80" height="28" rx="4" fill="#4e3d2f" stroke="#30241b" stroke-width="1.6"/><rect x="78" y="22" width="18" height="26" rx="2" fill="#f5d536" stroke="#a68c16" stroke-width="1.4"/><g fill="#1c1f22"><circle cx="38" cy="40" r="2.6"/><circle cx="56" cy="32" r="2.6"/><circle cx="48" cy="50" r="2.4"/><circle cx="86" cy="33" r="2"/></g><g stroke="#667" stroke-width="1"><line x1="34" y1="37" x2="42" y2="37"/><line x1="52" y1="29" x2="60" y2="29"/></g>';break;default:e=W("#4b9453","#275c2e","#2e6a36",1.2)}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${e}</svg>`}var ei=["live_climate","statistics","hardware"];function ri(a){return Array.isArray(a.ai_sections)&&a.ai_sections.length>0?a.ai_sections:[...ei]}function ii(a,e){if(e.selectedSections===null)return[...a];let t=new Set(e.selectedSections);return a.filter(r=>t.has(r))}function ai(a,e,t,r,i){let s=i.ai_prompts;if(!s)return[];let o=[];return s.overall_label&&s.overall_text&&o.push({id:"overall",label:s.overall_label,text:s.overall_text}),s.climate_label&&s.climate_text&&o.push({id:"climate",label:s.climate_label,text:s.climate_text}),(t.includes("camera")||e.photos.length>0)&&s.leaf_photo_label&&s.leaf_photo_text&&o.push({id:"leaf_photo",label:s.leaf_photo_label,text:s.leaf_photo_text}),a.phase==="drying"||a.phase==="curing"?s.drying_label&&s.drying_text&&o.push({id:"drying",label:s.drying_label,text:s.drying_text}):s.phase_label&&s.phase_text&&o.push({id:"phase",label:s.phase_label,text:s.phase_text}),t.includes("energy")&&s.energy_label&&s.energy_text&&o.push({id:"energy",label:s.energy_label,text:s.energy_text}),s.symptom_label&&s.symptom_text&&r.cause&&o.push({id:`symptom_${r.id}`,label:s.symptom_label.replace("{cause}",r.cause),text:s.symptom_text.replace("{cause}",r.cause).replace("{symptom}",r.label)}),o}function si(a,e,t,r,i){if(!a||!a.ai_task_entity||!a.entities?.status||!e)return f;let s=ri(a),o=ii(s,e),n=new Set(o),c=ai(a,e,s,t,r),l=o.length===s.length?(r.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(s.length)):(r.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(o.length)).replace("{total}",String(s.length)),u=e.photos.length>=3,p=f;if(e.error)p=h`
      <p class="hint" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${r.ai_error} ${e.error}
      </p>
    `;else if(e.result){let d=e.result.camera_attached?r.ai_cam_yes:e.result.camera_skipped_reason==="dark_period_guard"?r.ai_cam_dark:e.result.camera_skipped_reason==="disabled"&&r.ai_cam_disabled||r.ai_cam_no,m=Number(e.result.user_photos_attached||0),g=dr(e.result.analysis||"");p=h`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${a.name}</span>
          <span class="badge ${e.result.camera_attached?"badge-ok":"badge-soft"}">
            ${d}
          </span>
          ${m>0?h`
                <span class="badge badge-ok">
                  📷
                  ${(r.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(m))}
                </span>
              `:f}
        </div>
        <div class="ai-md">${ct(g)}</div>
      </div>
    `}return h`
    <div class="panel-card ai-panel" style="margin-top: 12px;">
      <div class="ai-panel-head">
        <div class="panel-title" style="margin-bottom: 0;">
          ✨ ${r.ai_title} · ${a.name}
        </div>
        <span class="badge badge-soft">${r.ai_readonly_badge||"Read-Only"}</span>
      </div>
      ${c.length>0?h`
            <div class="ai-chips-row">
              ${c.map(d=>h`
                  <button
                    type="button"
                    class="ai-chip ${e.focus.trim()===d.text.trim()?"active":""}"
                    data-ai-chip=${d.id}
                    @click=${()=>i.onSelectAiPrompt(d.text)}
                  >
                    ${d.label}
                  </button>
                `)}
            </div>
          `:f}
      <form
        class="ai-input-row"
        id="form-ai-check"
        @submit=${d=>{d.preventDefault(),i.onRunAiCheck()}}
      >
        <input
          id="in-ai-focus"
          class="search-input"
          style="margin-bottom: 0; flex: 1;"
          type="text"
          aria-label=${r.ai_focus_placeholder}
          placeholder=${r.ai_focus_placeholder}
          .value=${e.focus}
          @input=${d=>{let m=d.target;m&&i.onAiFocusInput(m.value)}}
        />
        <button
          type="submit"
          class="pill active"
          id="btn-run-ai"
          ?disabled=${e.busy}
        >
          ${e.busy?r.ai_running:r.ai_run_btn}
        </button>
      </form>
      <div class="ai-toolbar-row">
        <details class="ai-sources-dropdown" id="ai-sources-dropdown">
          <summary class="ai-tool-btn" aria-label=${r.ai_sources_title||"Context data sources"}>
            <span>${l}</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <div class="ai-sources-menu">
            <div class="ai-sources-menu-title">
              ${r.ai_sources_title||"Context data sources"}
            </div>
            ${s.map(d=>{let m=r.ai_sources?.[d]||d;return h`
                <label class="ai-source-option">
                  <input
                    type="checkbox"
                    data-ai-section=${d}
                    .checked=${n.has(d)}
                    @change=${()=>i.onToggleAiSection(d)}
                  />
                  <span>${m}</span>
                </label>
              `})}
          </div>
        </details>
        <input
          id="in-ai-photos"
          class="ai-file-input"
          type="file"
          accept="image/*"
          multiple
          @change=${d=>{let m=d.target;m?.files&&m.files.length>0&&(i.onAddAiPhotos(m.files),m.value="")}}
        />
        <button
          type="button"
          class="ai-tool-btn"
          id="btn-ai-photo"
          title=${r.ai_photo_btn_title||""}
          ?disabled=${u||e.busy}
          @click=${d=>{d.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
        >
          📷 ${r.ai_photo_btn||"Photo"}${e.photos.length>0?` (${e.photos.length}/${3})`:""}
        </button>
      </div>
      ${e.photos.length>0?h`
            <div class="ai-photo-strip">
              ${e.photos.map(d=>h`
                  <div class="ai-photo-thumb" data-photo-id=${d.id}>
                    <img src=${d.previewUrl} alt=${d.name} />
                    <button
                      type="button"
                      class="ai-photo-remove"
                      aria-label=${r.ai_photo_remove||"Remove photo"}
                      @click=${()=>i.onRemoveAiPhoto(d.id)}
                    >
                      ×
                    </button>
                  </div>
                `)}
            </div>
          `:f}
      ${p}
    </div>
  `}function ur({loc:a,zoneId:e,symptomId:t,docsUrl:r,activeCtx:i,live:s,aiState:o,callbacks:n}){let c=a.ui,l=a.decimal_sep||".",u=Array.isArray(a.triage_zones)?a.triage_zones:[],p=u.find(g=>g.id===e)||u[0];if(!p)return{template:f,zoneId:e,symptomId:t};let d=p.symptoms.find(g=>g.id===t)||p.symptoms[0];return{template:h`
    <div class="section-block">
      <div class="step-label">${c.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${he(pr(p.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${u.map(g=>h`
              <button
                type="button"
                class="pill ${g.id===p.id?"active":""}"
                aria-pressed=${g.id===p.id?"true":"false"}
                data-zone=${g.id}
                @click=${()=>n.onSelectZone(g.id,g.symptoms[0].id)}
              >
                ${g.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${c.diag_step2}</div>
      <div class="pill-row">
        ${p.symptoms.map(g=>h`
            <button
              type="button"
              class="pill pill-sub ${g.id===d.id?"active":""}"
              aria-pressed=${g.id===d.id?"true":"false"}
              data-symptom=${g.id}
              @click=${()=>n.onSelectSymptom(g.id)}
            >
              ${g.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${c.diag_cause}</div>
            <div class="result-title">${d.cause}</div>
          </div>
          <span class="badge badge-accent">${d.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${he(hr(d.id))}
            <div class="symptom-svg-caption">${c.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${c.diag_why}:</strong> ${d.why}
            </p>
            <div class="result-subhead">${c.diag_check}</div>
            <div data-live-slot="diag-live">
              ${Xe(i,s,d.id,c,l)}
            </div>
            <ul class="clean-list">
              ${d.check.map(g=>h`<li>${g}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${c.diag_action}</div>
        <p class="result-text">${d.action}</p>
        ${d.confused?h`
              <p class="result-text">
                <strong>${c.diag_confused}:</strong> ${d.confused}
              </p>
            `:f}
        <div class="result-footer">
          <span class="hint">${c.diag_note}</span>
          <a
            class="link-btn"
            href=${r(d.chapter)}
            target="_blank"
            rel="noopener noreferrer"
            >${c.read_chapter} ↗</a
          >
        </div>
      </div>
      ${si(i,o,d,c,n)}
    </div>
  `,zoneId:p.id,symptomId:d.id}}function gr(a){return a==="variable"?"badge-ok":a==="stepped"||a==="on_off"?"badge-info":a==="passive"?"badge-accent":"badge-soft"}function oi(a){return a==="P0"?"badge-danger":a==="P1"?"badge-warn":a==="P2"?"badge-info":"badge-soft"}function ni(a){return a==="core"?"imp-core":a==="high"?"imp-high":a==="situational"?"imp-situational":a==="not_needed"?"imp-not-needed":"imp-optional"}function li(a){return a==="full"?"badge-ok":a==="precision"?"badge-info":a==="starter"?"badge-accent":"badge-soft"}function mr({loc:a,lang:e,reports:t,recipesUrl:r,docsUrl:i,reportStateByEntity:s,callbacks:o}){let n=a.ui,c=a.decimal_sep||".",l=Array.isArray(t)?t:[],u=l.length>1,p=Array.isArray(a.chapters)&&a.chapters[0]?.file||"00-planning-and-setup-basics.md",d=n.setup_tiers||{},m=[{code:"T0",tier:"none",label:d.none||"Not configured"},{code:"T1",tier:"passive",label:d.passive||"Monitor only"},{code:"T2",tier:"on_off",label:d.on_off||"On / Off"},{code:"T3",tier:"stepped",label:d.stepped||"Stepped"},{code:"T4",tier:"variable",label:d.variable||"Variable / Loop"}];return h`
    <div class="section-block">
      ${u?h`<div class="panel-title">${n.setup_title}</div>`:f}
      <div class="tier-legend" aria-label=${n.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${n.setup_legend_title||"Control tiers:"}
        </span>
        ${m.map(g=>h`
            <span class="tier-legend-item">
              <span class="badge ${gr(g.tier)}">${g.code}</span>
              ${g.label}
            </span>
          `)}
      </div>

      ${l.map((g,k)=>{let $=g.i18n?.[e]||g.i18n?.en||g,A=Array.isArray($.capabilities)?$.capabilities:[],I=Array.isArray($.recommendations)?$.recommendations:[],L=_(Number(g.observed_hours||0),c,1),M=_(Number(g.observed_hours||0),c,0),H=_(Number(g.warmup_hours||72),c,0),S;I.length>0?S=h`<span class="badge badge-warn">
            ${n.setup_status_recs.replace("{count}",String(I.length))}
          </span>`:g.warmup_complete?S=h`<span class="badge badge-ok">${n.setup_status_ok}</span>`:S=h`<span class="badge badge-soft">
            ${n.setup_status_warmup.replace("{observed}",L).replace("{warmup}",H)}
          </span>`;let at=u?g.growbox:n.setup_title,R=g.status_entity_id||"",w=R&&s[R]||{scope:"current",busy:!1,statusText:"",statusKind:""};return h`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${at}</div>
              <div class="setup-header-badges">
                ${$.setup_stage_label?h`<span class="badge ${li(g.setup_stage)}">
                      ${$.setup_stage_label}
                    </span>`:f}
                ${S}
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>${n.setup_col_importance||"Importance"}</th>
                    <th>${n.setup_col_subsystem}</th>
                    <th>${n.setup_col_tier}</th>
                    <th>${n.setup_col_details}</th>
                  </tr>
                </thead>
                <tbody>
                  ${A.map(x=>{let N=!!(x.tier&&x.tier!=="none"),b=x.importance==="not_needed"&&!N,z=x.tier_code?`${x.tier_code} \xB7 `:"",D=f;if(x.advisor_status==="bottleneck"&&x.recommendation_code){let O=`rec-${k}-${x.recommendation_code}`;D=h`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${O}
                        @click=${()=>o.onScrollToRecommendation(O)}
                      >
                        ${n.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else x.advisor_status==="room_ok"&&x.advisor_status_label?D=h`<span class="setup-row-status setup-row-ok">
                        ${x.advisor_status_label}
                      </span>`:x.advisor_status==="not_needed"&&x.advisor_status_label&&(D=h`<span class="hint">
                        ${x.advisor_status_label}
                      </span>`);return h`
                      <tr class=${N?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${ni(x.importance)}">
                          ${x.importance_label||"\u2014"}
                        </td>
                        <td><strong>${x.label||x.subsystem||""}</strong></td>
                        <td>
                          ${b?h`<span class="badge badge-soft">
                                ${x.importance_label||"\u2014"}
                              </span>`:h`<span class="badge ${gr(x.tier)}">
                                ${`${z}${x.tier_label||x.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${x.detail||D!==f?h`${x.detail||""}${D}`:h`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${I.length>0?h`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${n.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${I.map(x=>h`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${k}-${x.code||""}`}
                          >
                            <span class="badge ${oi(x.priority)}">
                              ${x.priority||""}
                            </span>
                            <div>
                              <strong>${x.title||""}:</strong>
                              <span>${x.reason||""}</span>
                            </div>
                          </li>
                        `)}
                    </ul>
                  </div>
                `:f}

            ${g.warmup_complete?I.length===0?h`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${n.setup_all_good.replace("{observed}",M)}
                      </span>
                    </div>
                  `:f:h`
                  <div class="checklist-box">
                    <span class="hint">
                      ${n.setup_warmup_note.replace("{observed}",L).replaceAll("{warmup}",H)}
                    </span>
                  </div>
                `}

            ${R?h`
                  <div class="setup-download-bar">
                    <div class="panel-title" style="margin-bottom: 8px;">
                      ⬇ ${n.setup_report_title||"Download grow report"}
                    </div>
                    <div class="setup-download-controls">
                      <select
                        class="setup-download-select"
                        data-setup-report-scope=${R}
                        aria-label=${n.setup_report_scope_label||"Run scope"}
                        ?disabled=${w.busy}
                        .value=${w.scope}
                        @change=${x=>{let b=x.target?.value;(b==="current"||b==="latest"||b==="all")&&o.onChangeReportScope(R,b)}}
                      >
                        <option
                          value="current"
                          ?selected=${w.scope==="current"}
                        >
                          ${n.setup_report_scope_current||"Current run (interim)"}
                        </option>
                        <option
                          value="latest"
                          ?selected=${w.scope==="latest"}
                        >
                          ${n.setup_report_scope_latest||"Latest finished"}
                        </option>
                        <option value="all" ?selected=${w.scope==="all"}>
                          ${n.setup_report_scope_all||"All runs"}
                        </option>
                      </select>
                      ${["markdown","json","csv"].map(x=>{let N=x==="markdown"?"Markdown":x==="json"?"JSON":"CSV";return h`
                          <button
                            type="button"
                            class="mini-btn"
                            data-setup-report-format=${x}
                            data-setup-report-entity=${R}
                            data-setup-report-name=${g.growbox}
                            ?disabled=${w.busy}
                            @click=${()=>o.onDownloadReport(R,g.growbox,x)}
                          >
                            ⬇ ${N}
                          </button>
                        `})}
                    </div>
                    ${w.statusText?h`<div
                          class="setup-download-status ${w.statusKind}"
                          role="status"
                        >
                          ${w.statusText}
                        </div>`:f}
                  </div>
                `:f}
          </div>
        `})}

      <div class="result-footer">
        <a
          class="link-btn"
          href=${r}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_recipes_link} ↗</a
        >
        <a
          class="link-btn"
          href=${i(p)}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function _r({loc:a,lang:e,config:t,genetics:r,phaseMetric:i,phases:s,substrates:o,activeCtx:n,live:c,liveEntries:l,allLiveZones:u,callbacks:p}){let d=a.ui,m=a.decimal_sep||".",g=n?.phase||t.active_phase||null,k=t.active_substrate||null,$=Array.isArray(t.active_entries)?t.active_entries:null,A=!!($&&$.length>=2),I=$?$.filter(b=>Array.isArray(b.deviations)&&b.deviations.length>0):[],L=r==="autoflower",M=Number(t.autoflower_hours_on)||18,H=Math.max(0,Math.round((24-M)*10)/10),S=`${_(M,m)}/${_(H,m)}`,at=d.targets_genetics_auto.replace("{sched}",S),R=s.some(b=>!!b.akf_rh_cap_active),w=[{key:"vpd",label:d.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:d.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:d.chart_metric_rh||"RH %"},{key:"dli",label:d.chart_metric_dli||"DLI"}],x=rr({phases:s,metric:i,lang:e,sep:m,activePhase:g,activeEntries:$,live:c,liveEntries:l,t:d}),N=or({substrates:o,lang:e,sep:m,activeSub:k,activeEntries:$,liveZones:u.length?u:c?.zones||[],t:d});return h`
    <div class="section-block">
      <div data-live-slot="targets-bar">
        ${Qe(n,c,d,m)}
      </div>

      ${I.length>0?h`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${d.deviations_title}
              </div>
              ${I.map(b=>h`
                  <div class="deviation-group">
                    <div class="deviation-tent">${b.name}</div>
                    <ul class="clean-list">
                      ${(b.deviations||[]).map(z=>{let D=z.i18n?.[e]||z.i18n?.en||{};return h`
                          <li>
                            <strong>${D.label||""}:</strong>
                            <code>${D.configured||""}</code>
                            <span class="hint">
                              (${d.deviations_rec} ${D.recommended||""} ·
                              ${D.source||""})
                            </span>
                          </li>
                        `})}
                    </ul>
                  </div>
                `)}
            </div>
          `:f}

      <div class="targets-bar">
        <div class="panel-title" style="margin-bottom: 0;">
          ${d.chart_phase_title||d.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${w.map(b=>h`
              <button
                type="button"
                class="mini-btn ${i===b.key?"active":""}"
                aria-pressed=${i===b.key?"true":"false"}
                data-chart-metric=${b.key}
                @click=${()=>p.onSelectPhaseMetric(b.key)}
              >
                ${b.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${ct(x)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${d.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${L?"":"active"}"
            aria-pressed=${L?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>p.onSelectGenetics("photoperiod")}
          >
            ${d.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${L?"active":""}"
            aria-pressed=${L?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>p.onSelectGenetics("autoflower")}
          >
            ${at}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${d.col_phase}</th>
              <th>${d.col_light}</th>
              <th>${d.col_temp}</th>
              <th>${d.col_rh}</th>
              <th>${d.col_vpd}</th>
              <th>${d.col_dli}</th>
              <th>${d.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${s.map(b=>{let z=$?$.filter(U=>U.phase===b.phase).map(U=>U.name):[],D=$?z.length>0:b.phase===g,O=A&&z.length>0?`${d.active_badge} \xB7 ${z.join(", ")}`:d.active_badge,Y=b.names?.[e]||b.names?.en||b.phase,J=b.photoperiod_h===0?"0/24":L?S:`${_(b.photoperiod_h,m)}/${_(24-b.photoperiod_h,m)}`,j=`${_(b.day_temp_c[0],m)}\u2013${_(b.day_temp_c[1],m)}\xB0 / ${_(b.night_temp_c[0],m)}\u2013${_(b.night_temp_c[1],m)}\xB0`,v=`${_(b.target_rh_pct[0],m)}\u2013${_(b.target_rh_pct[1],m)}%${b.akf_rh_cap_active?"*":""}`,C=b.leaf_vpd_kpa?`${_(b.leaf_vpd_kpa[0],m,2)}\u2013${_(b.leaf_vpd_kpa[1],m,2)}`:"\u2014",E=b.dli_mol_m2_d?`${_(b.dli_mol_m2_d[0],m)}\u2013${_(b.dli_mol_m2_d[1],m)}`:"\u2014",F=L?b.ppfd_auto||b.ppfd_18h:b.ppfd_12h||b.ppfd_18h,K=F?`${F[0]}\u2013${F[1]}`:"\u2014";return h`
                <tr class=${D?"row-active":""}>
                  <td>
                    <strong>${Y}</strong>
                    ${D?h` <span class="badge badge-ok">${O}</span>`:f}
                  </td>
                  <td><code>${J}</code></td>
                  <td>${j}</td>
                  <td>${v}</td>
                  <td>${C}</td>
                  <td>${E}</td>
                  <td>${K}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${R?h`<div class="hint" style="margin-top: 6px;">${d.targets_akf_note}</div>`:f}

      <div class="panel-title" style="margin-top: 16px;">${d.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${ct(N)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${d.col_sub}</th>
              <th>${d.col_vwc}</th>
              <th>${d.col_pulse}</th>
              <th>${d.col_ph}</th>
              <th>${d.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${o.map(b=>{let z=$?$.filter(E=>Array.isArray(E.substrates)&&E.substrates.includes(b.substrate)).map(E=>E.name):[],D=$?z.length>0:b.substrate===k,O=A&&z.length>0?`${d.active_badge} \xB7 ${z.join(", ")}`:d.active_badge,Y=b.names?.[e]||b.names?.en||b.substrate,J=b.i18n?.[e]||b.i18n?.en||{},j=J.ec_veg||"",v=J.ec_flower||"",C=j===v?j:`${j} / ${v}`;return h`
                <tr class=${D?"row-active":""}>
                  <td>
                    <strong>${Y}</strong>
                    ${D?h` <span class="badge badge-ok">${O}</span>`:f}
                  </td>
                  <td>
                    ${_(b.veg_vwc_pct[0],m)}–${_(b.veg_vwc_pct[1],m)}% /
                    ${_(b.flower_vwc_pct[0],m)}–${_(b.flower_vwc_pct[1],m)}%
                  </td>
                  <td>${b.pulse_seconds}s / ${b.soak_minutes}m</td>
                  <td><code>${J.ph_range||""}</code></td>
                  <td><code>${C}</code></td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${d.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${d.drying_checklist_note}</div>
        <ul class="clean-list">
          ${d.drying_checklist_items.map(b=>h`<li>${b}</li>`)}
        </ul>
      </div>
    </div>
  `}var ci="https://github.com/manndreas/kraut-control/blob/main/docs/guide",di="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",pi="/kraut_control_static/field_guide_locale",hi=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",bt=new Map,ge=new Map,fr="kraut_control_field_guide_state_v1",br=["diagnostics","calculators","targets","chapters","setup"];function vr(a){return a.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var me=class extends V{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._aiStateByTent={};this._reportStateByEntity={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._handbookMode="chapters",this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._reportRev=0,this._restoreSessionState()}static{this.styles=Je}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_handbookMode:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0},_reportRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_restoreSessionState(){try{let r=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(fr);if(!r)return;let i=JSON.parse(r);if(!i||typeof i!="object")return;if(typeof i.tab=="string"&&br.includes(i.tab)&&(this._tab=i.tab),(i.handbookMode==="chapters"||i.handbookMode==="glossary")&&(this._handbookMode=i.handbookMode),typeof i.selectedTentIdx=="number"&&Number.isInteger(i.selectedTentIdx)&&i.selectedTentIdx>=0&&(this._selectedTentIdx=i.selectedTentIdx),typeof i.zoneId=="string"&&i.zoneId&&(this._zoneId=i.zoneId),typeof i.symptomId=="string"&&i.symptomId&&(this._symptomId=i.symptomId),typeof i.search=="string"&&(this._search=i.search),i.langManual&&typeof i.lang=="string"&&i.lang&&(this._lang=i.lang,this._langManual=!0),i.geneticsManual&&(i.genetics==="photoperiod"||i.genetics==="autoflower")&&(this._genetics=i.genetics,this._geneticsManual=!0),(i.dliMode==="ppfd_to_dli"||i.dliMode==="dli_to_ppfd")&&(this._dliMode=i.dliMode),(i.phaseChartMetric==="vpd"||i.phaseChartMetric==="temp"||i.phaseChartMetric==="rh"||i.phaseChartMetric==="dli")&&(this._phaseChartMetric=i.phaseChartMetric),typeof i.calcDirty=="boolean"&&(this._calcDirty=i.calcDirty),this._calcDirty){let s=o=>{let n=i[o];return typeof n=="number"&&Number.isFinite(n)?n:null};this._ppfd=s("_ppfd")??this._ppfd,this._targetDli=s("_targetDli")??this._targetDli,this._hours=s("_hours")??this._hours,this._airTemp=s("_airTemp")??this._airTemp,this._rh=s("_rh")??this._rh,this._leafOffset=s("_leafOffset")??this._leafOffset,this._nightTemp=s("_nightTemp")??this._nightTemp,this._roomTemp=s("_roomTemp")??this._roomTemp,this._roomRh=s("_roomRh")??this._roomRh,this._ecVal=s("_ecVal")??this._ecVal,this._tapEc=s("_tapEc")??this._tapEc,this._baseEc=s("_baseEc")??this._baseEc,this._mixLiters=s("_mixLiters")??this._mixLiters}if(i.aiStateByTent&&typeof i.aiStateByTent=="object"){for(let[s,o]of Object.entries(i.aiStateByTent))if(o&&typeof o=="object"){let n=o;this._aiStateByTent[s]={focus:typeof n.focus=="string"?n.focus:"",busy:!1,result:n.result??null,error:typeof n.error=="string"?n.error:null,selectedSections:Array.isArray(n.selectedSections)?n.selectedSections.filter(c=>typeof c=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let t=typeof window<"u"?window.sessionStorage:null;if(!t?.setItem)return;let r={};for(let[s,o]of Object.entries(this._aiStateByTent))r[s]={focus:o.focus||"",result:o.result??null,error:o.error??null,selectedSections:o.selectedSections?[...o.selectedSections]:null};let i={tab:this._tab,handbookMode:this._handbookMode,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:r,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};t.setItem(fr,JSON.stringify(i))}catch{}}_aiState(t){let r=t?.entry_id||t?.name||"default";return this._aiStateByTent[r]||(this._aiStateByTent[r]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[r]}_availableAiSections(t){return Array.isArray(t.ai_sections)&&t.ai_sections.length>0?t.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(t,r){let i=this._aiState(t),s=this._availableAiSections(t),o=new Set(i.selectedSections!==null?i.selectedSections:s);o.has(r)?o.delete(r):o.add(r);let n=s.filter(c=>o.has(c));i.selectedSections=n.length===s.length?null:n,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(t,r){let i=this._aiState(t),s=Math.max(0,3-i.photos.length);if(s===0)return;let o=Array.from(r).slice(0,s),n=this._localeData()?.ui;for(let c of o)try{let l=await Ve(c);i.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:c.name||"photo.jpg",previewUrl:l.previewUrl,base64:l.base64,mimeType:l.mimeType}),i.error=null}catch(l){let u=l instanceof Error?l.message:String(l);i.error=`${n?.ai_photo_error||"Could not attach photo:"} ${u}`}this._aiRev+=1}_removeAiPhoto(t,r){let i=this._aiState(t);i.photos=i.photos.filter(s=>s.id!==r),this._aiRev+=1}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(t=>String(t).trim().toLowerCase()):["en","de"]}_normalizeLang(t){let r=this._availableLocales(),i=String(t||"en").trim().toLowerCase().replace("_","-").split("-")[0];return r.includes(i)?i:r[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||pi).replace(/\/+$/,"")}_localeCacheKey(t){return`${this._localeBaseUrl()}|${t}`}_localeData(){return bt.get(this._localeCacheKey(this._lang))||(this._loadedLang?bt.get(this._localeCacheKey(this._loadedLang)):null)||bt.get(this._localeCacheKey("en"))||null}_ensureLocale(t){let r=this._localeCacheKey(t);if(bt.has(r)){this._loadedLang=t,this._localeError=null;return}let i=ge.get(r);if(!i){let s=this._localeBaseUrl(),o=async n=>{let c=`${s}/${encodeURIComponent(n)}.json${hi}`,l=await fetch(c);if(!l.ok)throw new Error(`HTTP ${l.status} (${n}.json)`);return await l.json()};i=(async()=>{try{let n=await o(t);return bt.set(r,n),n}catch(n){if(t!=="en"){let c=await o("en");return bt.set(this._localeCacheKey("en"),c),bt.set(r,c),c}throw n}finally{ge.delete(r)}})(),ge.set(r,i)}i.then(()=>{this._localeError=null,this._lang===t&&(this._loadedLang=t),this.requestUpdate()}).catch(s=>{this._localeError=s instanceof Error?s.message:String(s),this.requestUpdate()})}_needsConfigHydration(t){let r=Array.isArray(t.tent_contexts)&&t.tent_contexts.length>0,i=Array.isArray(t.phases)&&t.phases.length>0;return!r&&!i}_applyEffectiveConfig(t){if(this._config=t,!this._langManual&&t.language&&(this._lang=this._normalizeLang(t.language)),t.initial_tab&&br.includes(t.initial_tab)&&t.initial_tab===this._rawConfig.initial_tab&&(this._tab=t.initial_tab),typeof t.growbox=="string"&&t.growbox.trim()){let i=vr(t.growbox),o=this._tentContexts().findIndex(n=>n.entry_id===t.growbox||vr(n.name||"")===i);o>=0&&(this._selectedTentIdx=o)}let r=this._activeTent();if(!this._geneticsManual){let i=r?.genetics||t.active_genetics;i&&(this._genetics=i==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!(!this._hass||typeof this._hass.callWS!="function"||this._hydrating||this._hydrated)){this._hydrating=!0;try{let t={type:"kraut_control/field_guide_config"},r=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof r=="string"&&r.trim()&&(t.language=r.trim()),this._rawConfig.growbox&&(t.growbox=this._rawConfig.growbox);let i=await this._hass.callWS(t);if(this._hydrated=!0,i&&typeof i=="object"){let s={...i,...this._rawConfig,phases:this._rawConfig.phases??i.phases,substrates:this._rawConfig.substrates??i.substrates,tent_contexts:this._rawConfig.tent_contexts??i.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??i.setup_advisor,active_entries:this._rawConfig.active_entries??i.active_entries,live_telemetry:this._rawConfig.live_telemetry??i.live_telemetry};this._applyEffectiveConfig(s),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{this._hydrated=!0}finally{this._hydrating=!1}}}setConfig(t){this._rawConfig=t||{},this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(t){if(!t?.states)return"";let r=[];for(let i of this._tentContexts()){let s=i.entities;if(!s)continue;let o=[s.status,s.phase,s.temp,s.rh,s.vpd,s.dp_spread,s.condensation_risk,s.dli,s.ppfd,s.drying_eq,s.room_temp,s.room_rh];for(let n of s.zones||[])o.push(n.vwc,n.ec,n.ph,n.water_temp);for(let n of s.jars||[])o.push(n.rh);for(let n of o){if(!n)continue;let c=t.states[n],l=n===s.status?String(c?.attributes?.is_lights_on??""):"";r.push(`${n}=${c?.state??""}:${l}`)}}return r.join("|")}set hass(t){if(this._hass=t,!this._hydrated&&t&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&t){let i=t.locale?.language||t.language;if(i){let s=this._normalizeLang(i);if(s!==this._lang){this._lang=s,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(t);return}}}let r=this._computeLiveSignature(t);r!==this._lastLiveSig&&(this._lastLiveSig=r,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let t=this._tentContexts();return t.length?((this._selectedTentIdx>=t.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0),t[this._selectedTentIdx]):null}_readLive(t){return Ye(t,this._hass)}_docsUrl(t){let i=this._localeData()?.docs_lang||this._lang;return`${String(this._config.docs_base_url||ci).replace(/\/+$/,"")}/${i}/${t}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:Ue}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:Ge}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(t=>({name:t.name,phase:t.phase,live:this._readLive(t)}))}_allLiveZones(){let t=this._tentContexts(),r=t.length>=2,i=[];for(let s of t){let o=this._readLive(s);for(let n of o?.zones||[])i.push({...n,label:r&&s.name?`${s.name} \xB7 ${n.name}`:n.name})}return i}_hasReadableLiveValues(t){let r=t?this._readLive(t):null,i=this._config.live_telemetry||{};return[r?.temp??i.air_temp_c,r?.rh??i.rh_pct,r?.ppfd??i.ppfd,r?.roomTemp??i.room_temp_c,r?.roomRh??i.room_rh_pct].some(o=>typeof o=="number"&&Number.isFinite(o))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){return this._hasSetupAdvisor()?["diagnostics","calculators","targets","setup","chapters"]:["diagnostics","calculators","targets","chapters"]}_reportState(t){return this._reportStateByEntity[t]||(this._reportStateByEntity[t]={scope:"current",busy:!1,statusText:"",statusKind:""}),this._reportStateByEntity[t]}_syncLiveIntoCalculators(){let t=this._activeTent(),r=t?this._readLive(t):null,i=this._config.live_telemetry||{},s=(c,l,u,p)=>{let d=Math.round(c/p)*p;return Math.min(u,Math.max(l,Number(d.toFixed(2))))},o=!1,n=(c,l,u,p,d,m)=>{if(typeof l!="number"||!Number.isFinite(l))return;let g=s(l,u,p,d);c!==g&&(m(g),o=!0)};return n(this._airTemp,r?.temp??i.air_temp_c,14,34,.5,c=>{this._airTemp=c}),n(this._rh,r?.rh??i.rh_pct,30,85,1,c=>{this._rh=c}),n(this._leafOffset,r?.leafOffset??i.leaf_offset_c,-3,1,.5,c=>{this._leafOffset=c}),n(this._ppfd,r?.ppfd??i.ppfd,100,1400,10,c=>{this._ppfd=c}),n(this._hours,r?.hoursOn??i.hours_on,6,24,1,c=>{this._hours=c}),n(this._roomTemp,r?.roomTemp??i.room_temp_c,12,30,.5,c=>{this._roomTemp=c}),n(this._roomRh,r?.roomRh??i.room_rh_pct,25,85,1,c=>{this._roomRh=c}),o}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(t,r){switch(t){case"ppfd":this._ppfd=r;break;case"targetDli":this._targetDli=r;break;case"hours":this._hours=r;break;case"airTemp":this._airTemp=r;break;case"rh":this._rh=r;break;case"leafOffset":this._leafOffset=r;break;case"nightTemp":this._nightTemp=r;break;case"roomTemp":this._roomTemp=r;break;case"roomRh":this._roomRh=r;break;case"ecVal":this._ecVal=r;break;case"tapEc":this._tapEc=r;break;case"baseEc":this._baseEc=r;break;case"mixLiters":this._mixLiters=r;break}this._calcDirty=!0,this._persistSessionState()}async _downloadSetupReport(t,r,i){if(!t||!this._hass)return;let s=this._reportState(t);if(s.busy)return;let o=this._localeData()?.ui;s.busy=!0,s.statusText=o?.setup_report_busy||"Preparing report\u2026",s.statusKind="",this._reportRev+=1;try{let n=await ce(this._hass,{entityId:t,growboxName:r||"Growbox",runSelection:s.scope||"current",format:i});s.statusText=(o?.setup_report_done||"Downloaded {filename}").replace("{filename}",n.filename),s.statusKind="is-ok"}catch(n){let c=n instanceof Error?n.message:String(n);s.statusText=`${o?.setup_report_error||"Download failed:"} ${c}`,s.statusKind="is-error"}finally{s.busy=!1,this._reportRev+=1}}async _runAiCheck(){let t=this._activeTent();if(!t||!t.entities?.status||!this._hass)return;let r=this._aiState(t);if(!r.busy){r.busy=!0,r.error=null,this._aiRev+=1;try{let i=[];for(let n of r.photos){let c=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:n.base64});c?.media_content_id&&i.push({media_content_id:c.media_content_id,media_content_type:c.media_content_type||n.mimeType})}let s={};if(r.focus.trim()&&(s.focus=r.focus.trim()),r.selectedSections!==null){let n=this._availableAiSections(t),c=new Set(r.selectedSections),l=n.filter(u=>c.has(u));s.include_sections=l,s.include_statistics=l.includes("statistics"),n.includes("camera")&&(s.include_camera=l.includes("camera"))}i.length>0&&(s.attachments=i);let o=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:t.entities.status},service_data:s,return_response:!0});r.result=o?.response||o||null,r.photos=[]}catch(i){r.error=i instanceof Error?i.message:String(i)}finally{r.busy=!1,this._persistSessionState(),this._aiRev+=1}}}_onTabKeydown(t){let i=t.currentTarget?.getAttribute("data-tab");if(!i)return;let s=this._tabKeys(),o=s.indexOf(i);if(o<0)return;let n=-1;if(t.key==="ArrowRight"?n=(o+1)%s.length:t.key==="ArrowLeft"?n=(o-1+s.length)%s.length:t.key==="Home"?n=0:t.key==="End"&&(n=s.length-1),n<0)return;t.preventDefault();let c=s[n];this._tab=c,this._persistSessionState(),this.updateComplete.then(()=>{let l=this.shadowRoot?.getElementById(`tab-${c}`);l instanceof HTMLElement&&l.focus()})}_onTentSelectChange(t){let r=t.target;if(!r)return;let i=Number(r.value);if(!Number.isInteger(i)||i<0)return;this._selectedTentIdx=i,this._calcDirty=!1;let s=this._activeTent();!this._geneticsManual&&s?.genetics&&(this._genetics=s.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}render(){this._liveTick,this._aiRev,this._reportRev;let t=this._localeData();if(!t){this._ensureLocale(this._lang);let p=this._localeError?`Failed to load Field Guide translations (${this._localeError}).`:"Loading Kraut Field Guide\u2026";return h`<ha-card><div class="hint">${p}</div></ha-card>`}let r=this._lang,i=t.ui,s=this._tabKeys(),o=s.includes(this._tab)?this._tab:"diagnostics",n=this._activeTent(),c=this._readLive(n),l=f;if(o==="diagnostics"){let p=ur({loc:t,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:d=>this._docsUrl(d),activeCtx:n,live:c,aiState:n?this._aiState(n):null,callbacks:{onSelectZone:(d,m)=>{this._zoneId=d,this._symptomId=m,this._persistSessionState()},onSelectSymptom:d=>{this._symptomId=d,this._persistSessionState()},onAiFocusInput:d=>{let m=this._activeTent();m&&(this._aiState(m).focus=d,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:d=>{let m=this._activeTent();m&&(this._aiState(m).focus=d,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let g=this.shadowRoot?.getElementById("in-ai-focus");g&&typeof g.focus=="function"&&g.focus()}))},onToggleAiSection:d=>{let m=this._activeTent();m&&this._toggleAiSection(m,d)},onAddAiPhotos:d=>{let m=this._activeTent();m&&this._addAiPhotos(m,d)},onRemoveAiPhoto:d=>{let m=this._activeTent();m&&this._removeAiPhoto(m,d)},onRunAiCheck:()=>{this._runAiCheck()}}});this._zoneId=p.zoneId,this._symptomId=p.symptomId,l=p.template}else o==="calculators"?(this._calcDirty||this._syncLiveIntoCalculators(),l=nr({loc:t,inputs:this._calcInputs(),activeCtx:n,hasLive:this._hasReadableLiveValues(n),calcDirty:this._calcDirty,live:c,callbacks:{onSliderInput:(p,d)=>this._setCalcSliderValue(p,d),onSelectDliMode:p=>{this._dliMode=p,this._persistSessionState()},onSelectHoursPreset:p=>{this._hours=p,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}})):o==="targets"?l=_r({loc:t,lang:r,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:n,live:c,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:p=>{this._phaseChartMetric=p,this._persistSessionState()},onSelectGenetics:p=>{this._genetics=p,this._geneticsManual=!0,this._persistSessionState()}}}):o==="setup"?l=mr({loc:t,lang:r,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||di,docsUrl:p=>this._docsUrl(p),reportStateByEntity:this._reportStateByEntity,callbacks:{onScrollToRecommendation:p=>{this.shadowRoot?.getElementById(p)?.scrollIntoView?.({behavior:"smooth",block:"center"})},onChangeReportScope:(p,d)=>{this._reportState(p).scope=d,this._reportRev+=1},onDownloadReport:(p,d,m)=>{this._downloadSetupReport(p,d,m)}}}):l=lr({loc:t,handbookMode:this._handbookMode,search:this._search,docsUrl:p=>this._docsUrl(p),callbacks:{onSelectHandbookMode:p=>{this._handbookMode=p,this._persistSessionState()},onSearchInput:p=>{this._search=p,this._persistSessionState()}}});let u=this._tentContexts();return h`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${i.title}</div>
            <div class="subtitle">${i.subtitle}</div>
          </div>
          <div class="header-controls">
            ${u.length>=2?h`
                  <select
                    id="sel-tent"
                    class="tent-select"
                    aria-label=${i.tent_selector_label}
                    .value=${String(this._selectedTentIdx)}
                    @change=${this._onTentSelectChange}
                  >
                    ${u.map((p,d)=>h`
                        <option
                          value=${d}
                          ?selected=${d===this._selectedTentIdx}
                        >
                          ${p.name}
                        </option>
                      `)}
                  </select>
                `:f}
            <div
              class="lang-switch"
              role="group"
              aria-label=${i.lang_selector_label||"Language"}
            >
              ${this._availableLocales().map(p=>h`
                  <button
                    type="button"
                    class="lang-btn ${r===p?"active":""}"
                    aria-pressed=${r===p?"true":"false"}
                    data-lang=${p}
                    @click=${()=>{this._lang=p,this._langManual=!0,this._ensureLocale(p),this._persistSessionState()}}
                  >
                    ${p.toUpperCase()}
                  </button>
                `)}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">
          ${s.map(p=>{let d=o===p;return h`
              <button
                type="button"
                class="tab-btn ${d?"active":""}"
                id=${`tab-${p}`}
                role="tab"
                aria-selected=${d?"true":"false"}
                aria-controls=${`panel-${p}`}
                tabindex=${d?"0":"-1"}
                data-tab=${p}
                @click=${()=>{this._tab=p,this._persistSessionState()}}
                @keydown=${this._onTabKeydown}
              >
                ${i.tabs[p]}
              </button>
            `})}
        </div>
        <div
          id=${`panel-${o}`}
          role="tabpanel"
          aria-labelledby=${`tab-${o}`}
        >
          ${l}
        </div>
        <div class="card-footer">
          <span>${i.footer_prefix}</span>
          <a
            class="footer-link"
            href="https://github.com/sponsors/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${i.footer_sponsors}</a
          >
          <span>·</span>
          <a
            class="footer-link"
            href="https://ko-fi.com/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${i.footer_kofi}</a
          >
        </div>
      </ha-card>
    `}};Z("kraut-control-field-guide-card",me);st({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var _e=class extends V{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=rt`
    :host {
      display: block;
    }
    ha-card {
      padding: 14px 16px;
      color: var(--primary-text-color);
      background: var(--ha-card-background, var(--card-background-color, #fff));
    }
    .pt-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .pt-heading {
      font-size: 0.98rem;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .pt-tent-badge {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 600;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color);
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    }
    .pt-summary {
      font-size: 0.9rem;
      line-height: 1.45;
      margin-bottom: 8px;
    }
    .pt-targets {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 6px;
      font-family: var(--code-font-family, monospace);
      font-size: 0.82rem;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
    }
    .pt-deviations {
      margin: 8px 0 10px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid
        color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 8%,
        transparent
      );
      font-size: 0.82rem;
      line-height: 1.45;
    }
    .pt-list {
      margin: 6px 0 10px;
      padding-left: 18px;
      font-size: 0.88rem;
      line-height: 1.48;
    }
    .pt-list li {
      margin-bottom: 4px;
    }
    .pt-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
      font-size: 0.82rem;
    }
    .pt-link {
      color: var(--primary-color, #03a9f4);
      font-weight: 600;
      text-decoration: none;
    }
    .pt-link:hover {
      text-decoration: underline;
    }
    .pt-hint {
      font-size: 0.84rem;
      color: var(--secondary-text-color);
    }
    .pt-error {
      font-size: 0.84rem;
      color: var(--error-color, #d9534f);
    }
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||i,n=this._data?.status_entity_id||"",c=o&&s?s[o]?.state??"":"",l=n&&s?String(s[n]?.attributes?.phase??""):"";return`${t}|${r}|${i}|${c}|${l}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&this._data!==null)return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let s=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=s,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=i instanceof Error?i.message:String(i)}finally{r===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return h`
        <ha-card>
          <div class="pt-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return h`
        <ha-card>
          <div class="pt-hint">
            ${this._loading?"Loading KrautControl phase tip\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return h`
        <ha-card>
          <div class="pt-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.show_header!==!1,i=Array.isArray(t.deviations)?t.deviations:[],s=Array.isArray(t.tips)?t.tips:[],o=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return h`
      <ha-card>
        ${r?h`
              <div class="pt-header">
                <div class="pt-heading">📖 ${t.heading}</div>
                ${t.growbox?h`<span class="pt-tent-badge">${t.growbox}</span>`:f}
              </div>
            `:f}

        <div class="pt-summary">
          <strong>${t.phase_title}</strong>
          ${t.targets_summary?h` · ${t.targets_label}:
                <span class="pt-targets">${t.targets_summary}</span>`:f}
        </div>

        ${i.length>0?h`
              <div class="pt-deviations">
                <em>${t.deviates_label}:</em>
                ${i.map((n,c)=>h`
                    ${c>0?" \xB7 ":" "}
                    ${n.label} <code>${n.configured}</code>
                    (${t.rec_short} <code>${n.recommended}</code>,
                    ${n.source})
                  `)}
              </div>
            `:f}

        <ul class="pt-list">
          ${s.map(n=>h`<li>${n}</li>`)}
          ${o.map(n=>h`
              <li>
                <strong>
                  ${n.label} (${n.name}, VWC <code>${n.vwc_band}%</code>):
                </strong>
                ${n.tip}
              </li>
            `)}
        </ul>

        ${t.chapter_url&&t.chapter_label?h`
              <div class="pt-footer">
                <a
                  class="pt-link"
                  href=${t.chapter_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ${t.chapter_label} ↗
                </a>
              </div>
            `:f}
      </ha-card>
    `}};Z("kraut-control-phase-tip-card",_e);st({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});var P=1440,$t=12,Pt=576,q=22,it=26;function Ft(a,e){if(!Number.isFinite(e)||e<=0)return[];let t=(a%P+P)%P;if(e>=P)return[{startMin:0,endMin:P}];let r=t+e;return r<=P?[{startMin:t,endMin:r}]:[{startMin:t,endMin:P},{startMin:0,endMin:r-P}]}function ui(a,e){let t=(a%P+P)%P,r=(e%P+P)%P,i=t===r?P:(r-t+P)%P;return Ft(t,i)}function gi(a){let e=a.mode??"normal",t=a.quiet_hours_enabled?ui(a.quiet_hours_start_minutes??1320,a.quiet_hours_end_minutes??420):[];if(e==="continuous_dark")return{litSegments:[],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};if(e==="continuous_light")return{litSegments:[{startMin:0,endMin:P}],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};let r=a.lights_on_minutes??360,s=Math.max(0,Math.min(24,a.hours_on??18))*60,o=Ft(r,s),n=Math.min(s/2,Math.max(0,a.sunrise_ramp_minutes??0)),c=Math.min(s/2,Math.max(0,a.sunset_ramp_minutes??0)),l=Math.min(s,Math.max(0,a.pre_dark_purge_minutes??0)),u=a.is_dimmable&&n>0?Ft(r,n):[],p=a.is_dimmable&&c>0?Ft(r+s-c,c):[],d=l>0?Ft(r+s-l,l):[];return{litSegments:o,sunriseSegments:u,sunsetSegments:p,purgeSegments:d,quietSegments:t}}function mi(a){let e=Math.max(0,Math.round(a)),t=Math.floor(e/60),r=e%60;return t<=0?`${r} min`:r===0?`${t} h`:`${t} h ${r} min`}function _i(a,e){let t=a.server_local_minutes??0;if(!a.server_now_utc)return(t%P+P)%P;let r=Date.parse(a.server_now_utc);if(!Number.isFinite(r))return(t%P+P)%P;let i=Math.max(0,(e-r)/6e4);return((t+i)%P+P)%P}function fi(a,e){if(a.mode!=="normal")return null;if(a.next_transition_utc){let t=Date.parse(a.next_transition_utc);if(Number.isFinite(t))return Math.max(0,(t-e)/6e4)}return a.minutes_until_transition??null}function et(a){let e=Math.max(0,Math.min(P,a));return $t+e/P*Pt}function bi(a){let e=(Math.floor(a)%P+P)%P,t=String(Math.floor(e/60)).padStart(2,"0"),r=String(e%60).padStart(2,"0");return`${t}:${r}`}function vi(a,e){let t=r=>Number.isInteger(r)?String(r):String(Number(r.toFixed(1)));return`${t(a)}/${t(e)}`}var fe=class extends V{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._nowMs=Date.now()}static{this.styles=rt`
    :host {
      display: block;
    }
    ha-card {
      padding: 12px 14px 10px;
      color: var(--primary-text-color);
      background: var(--ha-card-background, var(--card-background-color, #fff));
    }
    .lc-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .lc-title {
      font-size: 0.95rem;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .lc-tent-badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 600;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color);
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    }
    .lc-status-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 10px;
      margin-bottom: 6px;
      font-size: 0.85rem;
      line-height: 1.35;
    }
    .lc-phase-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-weight: 600;
    }
    .lc-phase-pill.is-day {
      color: var(--warning-color, #d97706);
    }
    .lc-phase-pill.is-dark {
      color: var(--info-color, #5c6bc0);
    }
    .lc-countdown {
      color: var(--secondary-text-color);
      font-variant-numeric: tabular-nums;
      font-size: 0.82rem;
    }
    .lc-countdown strong {
      color: var(--primary-text-color);
    }
    .lc-svg-wrap {
      width: 100%;
      overflow: hidden;
    }
    svg.lc-svg {
      display: block;
      width: 100%;
      height: auto;
    }
    .lc-axis-lbl {
      font-size: 10.5px;
      fill: var(--secondary-text-color, #777);
      font-variant-numeric: tabular-nums;
    }
    .lc-now-lbl {
      font-size: 10.5px;
      font-weight: 700;
      fill: var(--primary-text-color, #111);
      font-variant-numeric: tabular-nums;
    }
    .lc-badges {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 6px;
    }
    .lc-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 600;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.13));
      color: var(--secondary-text-color);
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .lc-chip.is-guard {
      background: color-mix(in srgb, #5c6bc0 14%, transparent);
      border-color: color-mix(in srgb, #5c6bc0 45%, transparent);
      color: var(--primary-text-color);
    }
    .lc-chip.is-purge {
      background: color-mix(in srgb, #00acc1 14%, transparent);
      border-color: color-mix(in srgb, #00acc1 45%, transparent);
      color: var(--primary-text-color);
    }
    .lc-chip.is-warn {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 14%,
        transparent
      );
      border-color: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 48%,
        transparent
      );
      color: var(--primary-text-color);
    }
    .lc-chip.is-danger {
      background: color-mix(
        in srgb,
        var(--error-color, #e53935) 14%,
        transparent
      );
      border-color: color-mix(
        in srgb,
        var(--error-color, #e53935) 50%,
        transparent
      );
      color: var(--error-color, #e53935);
    }
    .lc-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      display: inline-block;
    }
    .lc-hint {
      font-size: 0.84rem;
      color: var(--secondary-text-color);
    }
    .lc-error {
      font-size: 0.84rem;
      color: var(--error-color, #d9534f);
    }
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-light-cycle-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{if(this._nowMs=Date.now(),this._data?.next_transition_utc){let t=Date.parse(this._data.next_transition_utc);Number.isFinite(t)&&this._nowMs>=t+2e3&&(this._lastFetchKey="",this._maybeRefresh())}},3e4))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,this._nowMs=Date.now(),t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||"",n=this._data?.status_entity_id||i,c=this._data?.next_transition_entity_id||"",l=this._data?.quiet_hours_entity_id||"",u=this._data?.grow_light_entity_id||"",p=o&&s?s[o]?.state??"":"",d=n&&s?s[n]?.state??"":"",m=n&&s?String(s[n]?.attributes?.is_lights_on??""):"",g=c&&s?s[c]?.state??"":"",k=l&&s?s[l]?.state??"":"",$=u&&s?s[u]?.state??"":"";return`${t}|${r}|${i}|${p}|${d}|${m}|${g}|${k}|${$}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&this._data!==null)return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/light_cycle",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let s=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=s,this._nowMs=Date.now(),this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=i instanceof Error?i.message:String(i)}finally{r===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_renderTimelineSvg(t,r,i){let s=`lc-clip-${t.entry_id||"default"}`,o=et(i),n=bi(i),c=o<$t+26?"start":o>$t+Pt-26?"end":"middle";return h`
      <div class="lc-svg-wrap">
        <svg
          class="lc-svg"
          viewBox="0 0 600 72"
          role="img"
          aria-label="${this._lbl("heading","24h Light Cycle")}"
        >
          <defs>
            <clipPath id="${s}">
              <rect
                x="${$t}"
                y="${q}"
                width="${Pt}"
                height="${it}"
                rx="7"
                ry="7"
              ></rect>
            </clipPath>
            <linearGradient id="lc-lit-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#fbbf24"></stop>
              <stop offset="100%" stop-color="#f59e0b"></stop>
            </linearGradient>
            <linearGradient id="lc-sunrise-grad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#312e81" stop-opacity="0.85"></stop>
              <stop offset="100%" stop-color="#fbbf24" stop-opacity="0"></stop>
            </linearGradient>
            <linearGradient id="lc-sunset-grad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#f59e0b" stop-opacity="0"></stop>
              <stop offset="100%" stop-color="#312e81" stop-opacity="0.85"></stop>
            </linearGradient>
          </defs>

          <!-- Dark-period base track -->
          <g clip-path="url(#${s})">
            <rect
              x="${$t}"
              y="${q}"
              width="${Pt}"
              height="${it}"
              fill="#263159"
            ></rect>

            <!-- Lit segments (supports overnight wrap) -->
            ${r.litSegments.map(l=>{let u=et(l.startMin),p=Math.max(1,et(l.endMin)-u);return mt`<rect x="${u}" y="${q}" width="${p}" height="${it}" fill="url(#lc-lit-grad)"></rect>`})}

            <!-- Sunrise ramp overlay -->
            ${r.sunriseSegments.map(l=>{let u=et(l.startMin),p=Math.max(2,et(l.endMin)-u);return mt`<rect x="${u}" y="${q}" width="${p}" height="${it}" fill="url(#lc-sunrise-grad)"></rect>`})}

            <!-- Sunset ramp overlay -->
            ${r.sunsetSegments.map(l=>{let u=et(l.startMin),p=Math.max(2,et(l.endMin)-u);return mt`<rect x="${u}" y="${q}" width="${p}" height="${it}" fill="url(#lc-sunset-grad)"></rect>`})}

            <!-- Pre-dark purge band (top ribbon before lights-off) -->
            ${r.purgeSegments.map(l=>{let u=et(l.startMin),p=Math.max(3,et(l.endMin)-u);return mt`<rect x="${u}" y="${q}" width="${p}" height="6" fill="#00acc1" fill-opacity="0.92"></rect>`})}

            <!-- Quiet hours overlay (bottom ribbon) -->
            ${r.quietSegments.map(l=>{let u=et(l.startMin),p=Math.max(2,et(l.endMin)-u);return mt`<rect x="${u}" y="${q+it-5}" width="${p}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`})}
          </g>

          <!-- Subtle outer border -->
          <rect
            x="${$t}"
            y="${q}"
            width="${Pt}"
            height="${it}"
            rx="7"
            ry="7"
            fill="none"
            stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
            stroke-width="1"
          ></rect>

          <!-- Hour grid ticks -->
          ${[0,360,720,1080,1440].map(l=>{let u=et(l),p=`${String(l/60).padStart(2,"0")}:00`,d=l===0?"start":l===1440?"end":"middle";return mt`
              <line x1="${u}" y1="${q+it}" x2="${u}" y2="${q+it+4}" stroke="var(--divider-color, rgba(127, 127, 127, 0.5))" stroke-width="1"></line>
              <text x="${u}" y="${q+it+17}" text-anchor="${d}" class="lc-axis-lbl">${p}</text>
            `})}

          <!-- Live wall-clock marker -->
          <line
            x1="${o}"
            y1="${q-4}"
            x2="${o}"
            y2="${q+it+3}"
            stroke="var(--primary-text-color, #111)"
            stroke-width="2"
          ></line>
          <circle
            cx="${o}"
            cy="${q-4}"
            r="3.5"
            fill="var(--primary-color, #03a9f4)"
            stroke="var(--ha-card-background, #fff)"
            stroke-width="1.5"
          ></circle>
          <text
            x="${o}"
            y="12"
            text-anchor="${c}"
            class="lc-now-lbl"
          >
            ${n}
          </text>
        </svg>
      </div>
    `}render(){if(this._error)return h`
        <ha-card>
          <div class="lc-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return h`
        <ha-card>
          <div class="lc-hint">
            ${this._loading?"Loading light cycle\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return h`
        <ha-card>
          <div class="lc-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.show_header!==!1,i=t.mode??"normal",s=gi(t),o=_i(t,this._nowMs),n=vi(t.hours_on??0,t.hours_off??24),c=fi(t,this._nowMs),l,u=f;if(i==="continuous_dark")l=`\u{1F319} ${this._lbl("continuous_dark","Continuous dark (0/24) \u2014 no scheduled switch")}`;else if(i==="continuous_light")l=`\u2600\uFE0F ${this._lbl("continuous_light","Continuous light (24/0) \u2014 no scheduled switch")}`;else{let m=!!t.is_lights_on,g=m?`\u2600\uFE0F ${this._lbl("day_period","Day period")}`:t.dark_period_light_leak_guard?`\u{1F6E1}\uFE0F ${this._lbl("dark_period_protected","Dark period protected")}`:`\u{1F319} ${this._lbl("dark_period","Dark period")}`,k=m&&t.is_dimmable&&typeof t.current_light_pct=="number"&&t.current_light_pct>0?` \xB7 ${Math.round(t.current_light_pct)}%`:"";l=`${g} (${n})${k}`;let $=t.next_transition_local||(t.next_transition_action==="off"?t.lights_off_time:t.lights_on_time)||"";if($){let I=(t.next_transition_action==="off"?this._lbl("lights_off_at","Lights off at {time}"):this._lbl("lights_on_at","Lights on at {time}")).replace("{time}",$),L=c!==null?this._lbl("in_duration","in {duration}").replace("{duration}",mi(c)):"";u=h`
          <span class="lc-countdown">
            <strong>${I}</strong>${L?` (${L})`:""}
          </span>
        `}}let p=i==="normal"&&!!t.is_dimmable&&((t.sunrise_ramp_minutes??0)>0||(t.sunset_ramp_minutes??0)>0),d=i==="normal"&&(t.pre_dark_purge_minutes??0)>0;return h`
      <ha-card>
        ${r?h`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading","24h Light Cycle")}
                </div>
                ${t.growbox?h`<span class="lc-tent-badge">${t.growbox}</span>`:f}
              </div>
            `:f}

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${i==="continuous_light"||t.is_lights_on?"is-day":"is-dark"}"
          >
            ${l}
          </span>
          ${u}
        </div>

        ${this._renderTimelineSvg(t,s,o)}

        <div class="lc-badges">
          ${i==="normal"&&t.lights_on_time&&t.lights_off_time?h`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${t.lights_on_time}–${t.lights_off_time}
                </span>
              `:f}
          ${t.dark_period_light_leak_guard?h`
                <span class="lc-chip is-guard">
                  🛡️ ${this._lbl("flowering_guard","Flowering dark guard")}
                </span>
              `:f}
          ${p?h`
                <span class="lc-chip">
                  ${this._lbl("ramp_label","Sunrise/Sunset ramp")}:
                  ${Math.round(t.sunrise_ramp_minutes??0)} min
                </span>
              `:f}
          ${d?h`
                <span class="lc-chip ${t.in_pre_dark_purge?"is-purge":""}">
                  <span class="lc-dot" style="background:#00acc1"></span>
                  ${this._lbl("purge_label","Pre-dark purge")}:
                  ${Math.round(t.pre_dark_purge_minutes??0)} min
                </span>
              `:f}
          ${t.quiet_hours_enabled?h`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#9575cd"></span>
                  ${this._lbl("quiet_hours_label","Quiet hours")}:
                  ${t.quiet_hours_start}–${t.quiet_hours_end}
                </span>
              `:f}
          ${t.inspection_light_active?h`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active","Inspection light active")}
                </span>
              `:f}
          ${t.thermal_shutoff_active?h`
                <span class="lc-chip is-danger">
                  🌡️ ${this._lbl("thermal_shutoff","Thermal shutoff (P0)")}
                </span>
              `:t.thermal_dimming_active?h`
                  <span class="lc-chip is-warn">
                    🌡️ ${this._lbl("thermal_dim","Thermal dimming")}
                  </span>
                `:f}
        </div>
      </ha-card>
    `}};Z("kraut-control-light-cycle-card",fe);st({type:"kraut-control-light-cycle-card",name:"KrautControl 24h Light Cycle",description:"Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",preview:!0});function xr(a,e){if(!a)return null;let t=Date.parse(a);if(!Number.isFinite(t))return null;let r=Math.max(1,Math.ceil((t-e)/6e4));if(r<60)return`${r} min`;let i=Math.floor(r/60),s=r%60;if(i<24)return s>0?`${i} h ${s} min`:`${i} h`;let o=Math.floor(i/24),n=i%24;return n>0?`${o} d ${n} h`:`${o} d`}function xi(a){switch(a){case"P0":return"prio-p0";case"P1":return"prio-p1";case"P2":return"prio-p2";case"P3":return"prio-p3";case"P4":return"prio-p4";default:return"prio-none"}}var be=class extends V{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._actionError=null,this._openMenuId=null,this._busyId=null,this._nowMs=Date.now()}static{this.styles=rt`
    :host {
      display: block;
    }
    ha-card {
      padding: 12px 14px;
      color: var(--primary-text-color);
      background: var(--ha-card-background, var(--card-background-color, #fff));
    }
    .ac-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .ac-title {
      font-size: 0.95rem;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .ac-summary-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-bottom: 8px;
    }
    .ac-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 600;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color);
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    }
    .ac-badge.is-amber {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 16%,
        transparent
      );
      border-color: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 55%,
        transparent
      );
      color: var(--primary-text-color);
    }
    .ac-safety-note {
      font-size: 0.75rem;
      line-height: 1.38;
      color: var(--secondary-text-color);
      padding: 6px 9px;
      border-radius: 8px;
      margin-bottom: 8px;
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 10%,
        transparent
      );
      border: 1px solid
        color-mix(in srgb, var(--warning-color, #ff9800) 38%, transparent);
    }
    .ac-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ac-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 9px 10px;
      border-radius: 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.06));
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .ac-row.is-excluded {
      border-color: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 65%,
        transparent
      );
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 10%,
        transparent
      );
    }
    .ac-row.is-hold {
      border-color: color-mix(in srgb, #fb8c00 55%, transparent);
      background: color-mix(in srgb, #fb8c00 8%, transparent);
    }
    .ac-row.is-fault {
      border-color: color-mix(
        in srgb,
        var(--error-color, #e53935) 55%,
        transparent
      );
    }
    .ac-row-main {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .ac-ident {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      min-width: 0;
      flex: 1 1 160px;
      background: none;
      border: none;
      padding: 0;
      margin: 0;
      text-align: left;
      color: inherit;
      cursor: pointer;
      font: inherit;
    }
    .ac-ident:hover .ac-name {
      text-decoration: underline;
    }
    .ac-icon {
      --mdc-icon-size: 20px;
      color: var(--primary-color, #03a9f4);
      margin-top: 1px;
      flex: 0 0 auto;
    }
    .ac-row.is-excluded .ac-icon,
    .ac-row.is-hold .ac-icon {
      color: var(--warning-color, #ff9800);
    }
    .ac-row.is-fault .ac-icon {
      color: var(--error-color, #e53935);
    }
    .ac-ident-text {
      min-width: 0;
    }
    .ac-name {
      font-size: 0.88rem;
      font-weight: 600;
      line-height: 1.25;
      word-break: break-word;
    }
    .ac-sub {
      font-size: 0.74rem;
      color: var(--secondary-text-color);
      margin-top: 1px;
    }
    .ac-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 0 auto;
    }
    .ac-btn {
      appearance: none;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--ha-card-background, var(--card-background-color, #fff));
      color: var(--primary-text-color);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 0.74rem;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      font-family: inherit;
    }
    .ac-btn:hover:not(:disabled) {
      border-color: var(--primary-color, #03a9f4);
    }
    .ac-btn:disabled {
      opacity: 0.55;
      cursor: default;
    }
    .ac-btn.is-resume {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 20%,
        transparent
      );
      border-color: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 65%,
        transparent
      );
    }
    .ac-details {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 0.78rem;
      line-height: 1.35;
    }
    .ac-state-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 6px;
      font-family: var(--code-font-family, monospace);
      font-size: 0.75rem;
      background: var(--ha-card-background, rgba(127, 127, 127, 0.14));
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .ac-prio {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 6px;
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .prio-p0 {
      background: color-mix(
        in srgb,
        var(--error-color, #e53935) 20%,
        transparent
      );
      color: var(--error-color, #e53935);
    }
    .prio-p1 {
      background: color-mix(in srgb, #f4511e 18%, transparent);
      color: #f4511e;
    }
    .prio-p2 {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 18%,
        transparent
      );
      color: var(--warning-color, #e65100);
    }
    .prio-p3 {
      background: color-mix(in srgb, #26a69a 18%, transparent);
      color: #00897b;
    }
    .prio-p4 {
      background: color-mix(in srgb, #5c6bc0 18%, transparent);
      color: #5c6bc0;
    }
    .prio-none {
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color);
    }
    .ac-reason {
      color: var(--secondary-text-color);
    }
    .ac-menu {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      padding-top: 4px;
      border-top: 1px dashed var(--divider-color, rgba(127, 127, 127, 0.25));
    }
    .ac-menu-btn {
      appearance: none;
      border: 1px solid
        color-mix(in srgb, var(--warning-color, #ff9800) 50%, transparent);
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 12%,
        transparent
      );
      color: var(--primary-text-color);
      border-radius: 8px;
      padding: 4px 9px;
      font-size: 0.74rem;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
    }
    .ac-menu-btn:hover:not(:disabled) {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 24%,
        transparent
      );
    }
    .ac-menu-btn.is-cancel {
      border-color: var(--divider-color, rgba(127, 127, 127, 0.3));
      background: transparent;
      color: var(--secondary-text-color);
    }
    .ac-hint {
      font-size: 0.84rem;
      color: var(--secondary-text-color);
    }
    .ac-error {
      font-size: 0.82rem;
      color: var(--error-color, #d9534f);
      margin-bottom: 6px;
    }
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_actionError:{state:!0},_openMenuId:{state:!0},_busyId:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-actuators-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._nowMs=Date.now()},3e4))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,this._nowMs=Date.now(),t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){let t=this._data?.devices?.length??3;return Math.max(3,Math.min(10,1+t))}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._config.scope||"all",o=this._hass?.states,n=this._data?.status_entity_id||i,c=this._data?.lung_room_status_entity_id||"",l=[t,r,i,s];if(n&&o&&o[n]){let u=o[n];l.push(u?.state??"",String(u?.attributes?.reason_key??""),String(u?.attributes?.excluded_actuators_count??""),String(u?.attributes?.manual_override_active??""))}if(c&&o&&o[c]&&l.push(o[c]?.state??""),this._data?.devices&&o)for(let u of this._data.devices){let p=o[u.actuator_id];p&&l.push(`${u.actuator_id}=${p.state}:${String(p.attributes?.percentage??p.attributes?.brightness??"")}`)}return l.join("|")}async _maybeRefresh(t=!1){if(!this._hass||typeof this._hass.callWS!="function")return;let r=this._computeWatchKey();if(!t&&r===this._lastFetchKey&&this._data!==null)return;this._lastFetchKey=r;let i=++this._fetchSeq;this._loading=!0,this._error=null;try{let s={type:"kraut_control/actuator_overview",language:this._resolvedLang()};this._config.growbox&&(s.growbox=this._config.growbox),this._config.entity&&(s.entity_id=this._config.entity),this._config.scope&&(s.scope=this._config.scope);let o=await this._hass.callWS(s);if(i!==this._fetchSeq)return;this._data=o,this._nowMs=Date.now(),this._lastFetchKey=this._computeWatchKey()}catch(s){if(i!==this._fetchSeq)return;this._error=s instanceof Error?s.message:String(s)}finally{i===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_openMoreInfo(t){this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}async _setExclusion(t,r,i){let s=this._data?.status_entity_id||this._config.entity;if(!this._hass||!s)return;this._busyId=t,this._actionError=null,this._openMenuId=null;let o={actuator_entity_id:t,excluded:r};r&&typeof i=="number"&&(o.duration_minutes=i);try{typeof this._hass.callService=="function"?await this._hass.callService("kraut_control","set_actuator_exclusion",o,{entity_id:s}):await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"set_actuator_exclusion",service_data:o,target:{entity_id:s}}),await this._maybeRefresh(!0)}catch(n){this._actionError=n instanceof Error?n.message:String(n)}finally{this._busyId=null}}_renderDeviceRow(t){let r=t.excluded,i=t.control_state==="manual_hold",s=t.control_state==="unavailable"||t.control_state==="mode_conflict",o=r?"ac-row is-excluded":i?"ac-row is-hold":s?"ac-row is-fault":"ac-row",n=this._busyId===t.actuator_id,c=this._openMenuId===t.actuator_id,l=f;if(r){let p=xr(t.excluded_until,this._nowMs),d=p?this._lbl("paused_remaining","Paused \xB7 {duration}").replace("{duration}",p):this._lbl("paused_indefinite","Paused \xB7 Manual");l=h`<span class="ac-badge is-amber">⏸ ${d}</span>`}else if(i){let p=xr(t.manual_hold_until,this._nowMs),d=p?this._lbl("hold_remaining","Hold \xB7 {duration}").replace("{duration}",p):t.control_state_label;l=h`<span class="ac-badge is-amber">✋ ${d}</span>`}let u=t.has_command&&t.target_label&&t.target_label!=="\u2014";return h`
      <div class="${o}" data-actuator-id="${t.actuator_id}">
        <div class="ac-row-main">
          <button
            type="button"
            class="ac-ident"
            @click=${()=>this._openMoreInfo(t.actuator_id)}
            title="${t.actuator_id}"
          >
            <ha-icon class="ac-icon" icon="${t.icon}"></ha-icon>
            <div class="ac-ident-text">
              <div class="ac-name">${t.name}</div>
              <div class="ac-sub">${t.role_label} · ${t.scope_label}</div>
            </div>
          </button>

          <div class="ac-actions">
            ${l}
            ${r||i?h`
                  <button
                    type="button"
                    class="ac-btn is-resume"
                    ?disabled=${n}
                    @click=${()=>this._setExclusion(t.actuator_id,!1)}
                  >
                    ▶ ${this._lbl("resume_btn","Resume")}
                  </button>
                `:h`
                  <button
                    type="button"
                    class="ac-btn"
                    ?disabled=${n}
                    @click=${()=>{this._openMenuId=c?null:t.actuator_id}}
                  >
                    ⏸ ${this._lbl("pause_btn","Pause")}
                  </button>
                `}
          </div>
        </div>

        <div class="ac-details">
          <span class="ac-state-pill">
            ${t.actual_label}${u?` \u2192 ${t.target_label}`:""}
          </span>
          ${typeof t.power_w=="number"?h`<span class="ac-badge">${t.power_w} W</span>`:f}
          ${t.priority?h`
                <span class="ac-prio ${xi(t.priority)}">
                  ${t.priority}
                </span>
              `:f}
          <span class="ac-reason">${t.reason_label}</span>
        </div>

        ${c?h`
              <div class="ac-menu">
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${n}
                  @click=${()=>this._setExclusion(t.actuator_id,!0,30)}
                >
                  ${this._lbl("opt_30m","30 min")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${n}
                  @click=${()=>this._setExclusion(t.actuator_id,!0,120)}
                >
                  ${this._lbl("opt_2h","2 h")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${n}
                  @click=${()=>this._setExclusion(t.actuator_id,!0,1440)}
                >
                  ${this._lbl("opt_24h","24 h")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${n}
                  @click=${()=>this._setExclusion(t.actuator_id,!0)}
                >
                  ${this._lbl("opt_indefinite","Until resumed")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn is-cancel"
                  @click=${()=>{this._openMenuId=null}}
                >
                  ${this._lbl("cancel_btn","Cancel")}
                </button>
              </div>
            `:f}
      </div>
    `}render(){if(this._error)return h`
        <ha-card>
          <div class="ac-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return h`
        <ha-card>
          <div class="ac-hint">
            ${this._loading?"Loading regulated devices\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return h`
        <ha-card>
          <div class="ac-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.show_header!==!1,i=Array.isArray(t.devices)?t.devices:[],s=t.excluded_count??0,o=t.manual_hold_count??0;return h`
      <ha-card>
        ${r?h`
              <div class="ac-header">
                <div class="ac-title">
                  ⚙️ ${this._lbl("heading","Regulated Devices")}
                </div>
                ${t.growbox?h`<span class="ac-badge">${t.growbox}</span>`:f}
              </div>
            `:f}

        ${s>0||o>0?h`
              <div class="ac-summary-bar">
                ${s>0?h`
                      <span class="ac-badge is-amber">
                        ⏸
                        ${this._lbl("summary_excluded","{count} paused").replace("{count}",String(s))}
                      </span>
                    `:f}
                ${o>0?h`
                      <span class="ac-badge is-amber">
                        ✋
                        ${this._lbl("summary_holds","{count} manual hold").replace("{count}",String(o))}
                      </span>
                    `:f}
              </div>
            `:f}

        ${s>0?h`
              <div class="ac-safety-note">
                🛡️
                ${this._lbl("p0_safety_note","P0 emergency cutoffs (water leak, \u2265 43 \xB0C over-temp) remain active even while paused.")}
              </div>
            `:f}

        ${this._actionError?h`<div class="ac-error">${this._actionError}</div>`:f}

        ${i.length===0?h`
              <div class="ac-hint">
                ${this._lbl("empty","No actuators configured for this growbox yet.")}
              </div>
            `:h`
              <div class="ac-list">
                ${i.map(n=>this._renderDeviceRow(n))}
              </div>
            `}
      </ha-card>
    `}};Z("kraut-control-actuators-card",be);st({type:"kraut-control-actuators-card",name:"KrautControl Regulated Devices",description:"Live overview of all regulated growbox, irrigation, and Lung-Room actuators with actual/target state, reason, P0\u2013P4 priority, and 1-click temporary exclusion.",preview:!0});
