// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function V(s,e){typeof customElements<"u"&&!customElements.get(s)&&customElements.define(s,e)}function it(s){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(e=>e.type===s.type)||window.customCards.push(s))}function Jt(s,e){let t=s?.language||e?.locale?.language||e?.language;return typeof t=="string"&&t.trim()?t.trim():void 0}var Vt=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config"},i=Jt(e,t);i&&(r.language=i);let a=await t.callWS(r);return e?.title?{...a,title:e.title}:a}},Zt=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config",view:e?.view||"growbox"};e?.growbox&&(r.growbox=e.growbox);let i=Jt(e,t);return i&&(r.language=i),{...await t.callWS(r),...e?.title?{title:e.title}:{},...e?.icon?{icon:e.icon}:{},...e?.path?{path:e.path}:{}}}},Qt=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config",section:e?.section||"cockpit"};e?.growbox&&(r.growbox=e.growbox),e?.room&&(r.room=e.room);let i=Jt(e,t);i&&(r.language=i);let a=await t.callWS(r);return typeof e?.column_span=="number"&&Number.isInteger(e.column_span)&&e.column_span>0?{...a,column_span:e.column_span}:a}};V("ll-strategy-dashboard-kraut-control",Vt);V("ll-strategy-view-kraut-control",Zt);V("ll-strategy-section-kraut-control",Qt);var Ht=globalThis,Ut=Ht.ShadowRoot&&(Ht.ShadyCSS===void 0||Ht.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,Yt=Symbol(),Se=new WeakMap,Ct=class{constructor(e,t,r){if(this._$cssResult$=!0,r!==Yt)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o,t=this.t;if(Ut&&e===void 0){let r=t!==void 0&&t.length===1;r&&(e=Se.get(t)),e===void 0&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),r&&Se.set(t,e))}return e}toString(){return this.cssText}},Le=s=>new Ct(typeof s=="string"?s:s+"",void 0,Yt),X=(s,...e)=>{let t=s.length===1?s[0]:e.reduce((r,i,a)=>r+(o=>{if(o._$cssResult$===!0)return o.cssText;if(typeof o=="number")return o;throw Error("Value passed to 'css' function must be a 'css' function result: "+o+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(i)+s[a+1],s[0]);return new Ct(t,s,Yt)},Ce=(s,e)=>{if(Ut)s.adoptedStyleSheets=e.map(t=>t instanceof CSSStyleSheet?t:t.styleSheet);else for(let t of e){let r=document.createElement("style"),i=Ht.litNonce;i!==void 0&&r.setAttribute("nonce",i),r.textContent=t.cssText,s.appendChild(r)}},Xt=Ut?s=>s:s=>s instanceof CSSStyleSheet?(e=>{let t="";for(let r of e.cssRules)t+=r.cssText;return Le(t)})(s):s;var{is:Ar,defineProperty:Rr,getOwnPropertyDescriptor:Er,getOwnPropertyNames:Pr,getOwnPropertySymbols:jr,getPrototypeOf:Fr}=Object,Nt=globalThis,Me=Nt.trustedTypes,Ir=Me?Me.emptyScript:"",Dr=Nt.reactiveElementPolyfillSupport,Mt=(s,e)=>s,te={toAttribute(s,e){switch(e){case Boolean:s=s?Ir:null;break;case Object:case Array:s=s==null?s:JSON.stringify(s)}return s},fromAttribute(s,e){let t=s;switch(e){case Boolean:t=s!==null;break;case Number:t=s===null?null:Number(s);break;case Object:case Array:try{t=JSON.parse(s)}catch{t=null}}return t}},Ae=(s,e)=>!Ar(s,e),Te={attribute:!0,type:String,converter:te,reflect:!1,useDefault:!1,hasChanged:Ae};Symbol.metadata??=Symbol("metadata"),Nt.litPropertyMetadata??=new WeakMap;var lt=class extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=Te){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){let r=Symbol(),i=this.getPropertyDescriptor(e,r,t);i!==void 0&&Rr(this.prototype,e,i)}}static getPropertyDescriptor(e,t,r){let{get:i,set:a}=Er(this.prototype,e)??{get(){return this[t]},set(o){this[t]=o}};return{get:i,set(o){let n=i?.call(this);a?.call(this,o),this.requestUpdate(e,n,r)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??Te}static _$Ei(){if(this.hasOwnProperty(Mt("elementProperties")))return;let e=Fr(this);e.finalize(),e.l!==void 0&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(Mt("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(Mt("properties"))){let t=this.properties,r=[...Pr(t),...jr(t)];for(let i of r)this.createProperty(i,t[i])}let e=this[Symbol.metadata];if(e!==null){let t=litPropertyMetadata.get(e);if(t!==void 0)for(let[r,i]of t)this.elementProperties.set(r,i)}this._$Eh=new Map;for(let[t,r]of this.elementProperties){let i=this._$Eu(t,r);i!==void 0&&this._$Eh.set(i,t)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){let t=[];if(Array.isArray(e)){let r=new Set(e.flat(1/0).reverse());for(let i of r)t.unshift(Xt(i))}else e!==void 0&&t.push(Xt(e));return t}static _$Eu(e,t){let r=t.attribute;return r===!1?void 0:typeof r=="string"?r:typeof e=="string"?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),this.renderRoot!==void 0&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){let e=new Map,t=this.constructor.elementProperties;for(let r of t.keys())this.hasOwnProperty(r)&&(e.set(r,this[r]),delete this[r]);e.size>0&&(this._$Ep=e)}createRenderRoot(){let e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return Ce(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,r){this._$AK(e,r)}_$ET(e,t){let r=this.constructor.elementProperties.get(e),i=this.constructor._$Eu(e,r);if(i!==void 0&&r.reflect===!0){let a=(r.converter?.toAttribute!==void 0?r.converter:te).toAttribute(t,r.type);this._$Em=e,a==null?this.removeAttribute(i):this.setAttribute(i,a),this._$Em=null}}_$AK(e,t){let r=this.constructor,i=r._$Eh.get(e);if(i!==void 0&&this._$Em!==i){let a=r.getPropertyOptions(i),o=typeof a.converter=="function"?{fromAttribute:a.converter}:a.converter?.fromAttribute!==void 0?a.converter:te;this._$Em=i;let n=o.fromAttribute(t,a.type);this[i]=n??this._$Ej?.get(i)??n,this._$Em=null}}requestUpdate(e,t,r,i=!1,a){if(e!==void 0){let o=this.constructor;if(i===!1&&(a=this[e]),r??=o.getPropertyOptions(e),!((r.hasChanged??Ae)(a,t)||r.useDefault&&r.reflect&&a===this._$Ej?.get(e)&&!this.hasAttribute(o._$Eu(e,r))))return;this.C(e,t,r)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(e,t,{useDefault:r,reflect:i,wrapped:a},o){r&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,o??t??this[e]),a!==!0||o!==void 0)||(this._$AL.has(e)||(this.hasUpdated||r||(t=void 0),this._$AL.set(e,t)),i===!0&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(t){Promise.reject(t)}let e=this.scheduleUpdate();return e!=null&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[i,a]of this._$Ep)this[i]=a;this._$Ep=void 0}let r=this.constructor.elementProperties;if(r.size>0)for(let[i,a]of r){let{wrapped:o}=a,n=this[i];o!==!0||this._$AL.has(i)||n===void 0||this.C(i,void 0,a,n)}}let e=!1,t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(r=>r.hostUpdate?.()),this.update(t)):this._$EM()}catch(r){throw e=!1,this._$EM(),r}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(t=>t.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(t=>this._$ET(t,this[t])),this._$EM()}updated(e){}firstUpdated(e){}};lt.elementStyles=[],lt.shadowRootOptions={mode:"open"},lt[Mt("elementProperties")]=new Map,lt[Mt("finalized")]=new Map,Dr?.({ReactiveElement:lt}),(Nt.reactiveElementVersions??=[]).push("2.1.2");var ne=globalThis,Re=s=>s,Ot=ne.trustedTypes,Ee=Ot?Ot.createPolicy("lit-html",{createHTML:s=>s}):void 0,He="$lit$",ht=`lit$${Math.random().toFixed(9).slice(2)}$`,Ue="?"+ht,Hr=`<${Ue}>`,_t=document,At=()=>_t.createComment(""),Rt=s=>s===null||typeof s!="object"&&typeof s!="function",le=Array.isArray,Ur=s=>le(s)||typeof s?.[Symbol.iterator]=="function",ee=`[ 	
\f\r]`,Tt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,Pe=/-->/g,je=/>/g,ut=RegExp(`>|${ee}(?:([^\\s"'>=/]+)(${ee}*=${ee}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),Fe=/'/g,Ie=/"/g,Ne=/^(?:script|style|textarea|title)$/i,ce=s=>(e,...t)=>({_$litType$:s,strings:e,values:t}),p=ce(1),mt=ce(2),Oi=ce(3),ct=Symbol.for("lit-noChange"),_=Symbol.for("lit-nothing"),De=new WeakMap,gt=_t.createTreeWalker(_t,129);function Oe(s,e){if(!le(s)||!s.hasOwnProperty("raw"))throw Error("invalid template strings array");return Ee!==void 0?Ee.createHTML(e):e}var Nr=(s,e)=>{let t=s.length-1,r=[],i,a=e===2?"<svg>":e===3?"<math>":"",o=Tt;for(let n=0;n<t;n++){let c=s[n],l,h,d=-1,u=0;for(;u<c.length&&(o.lastIndex=u,h=o.exec(c),h!==null);)u=o.lastIndex,o===Tt?h[1]==="!--"?o=Pe:h[1]!==void 0?o=je:h[2]!==void 0?(Ne.test(h[2])&&(i=RegExp("</"+h[2],"g")),o=ut):h[3]!==void 0&&(o=ut):o===ut?h[0]===">"?(o=i??Tt,d=-1):h[1]===void 0?d=-2:(d=o.lastIndex-h[2].length,l=h[1],o=h[3]===void 0?ut:h[3]==='"'?Ie:Fe):o===Ie||o===Fe?o=ut:o===Pe||o===je?o=Tt:(o=ut,i=void 0);let g=o===ut&&s[n+1].startsWith("/>")?" ":"";a+=o===Tt?c+Hr:d>=0?(r.push(l),c.slice(0,d)+He+c.slice(d)+ht+g):c+ht+(d===-2?n:g)}return[Oe(s,a+(s[t]||"<?>")+(e===2?"</svg>":e===3?"</math>":"")),r]},Et=class s{constructor({strings:e,_$litType$:t},r){let i;this.parts=[];let a=0,o=0,n=e.length-1,c=this.parts,[l,h]=Nr(e,t);if(this.el=s.createElement(l,r),gt.currentNode=this.el.content,t===2||t===3){let d=this.el.content.firstChild;d.replaceWith(...d.childNodes)}for(;(i=gt.nextNode())!==null&&c.length<n;){if(i.nodeType===1){if(i.hasAttributes())for(let d of i.getAttributeNames())if(d.endsWith(He)){let u=h[o++],g=i.getAttribute(d).split(ht),f=/([.?@])?(.*)/.exec(u);c.push({type:1,index:a,name:f[2],strings:g,ctor:f[1]==="."?ie:f[1]==="?"?ae:f[1]==="@"?se:yt}),i.removeAttribute(d)}else d.startsWith(ht)&&(c.push({type:6,index:a}),i.removeAttribute(d));if(Ne.test(i.tagName)){let d=i.textContent.split(ht),u=d.length-1;if(u>0){i.textContent=Ot?Ot.emptyScript:"";for(let g=0;g<u;g++)i.append(d[g],At()),gt.nextNode(),c.push({type:2,index:++a});i.append(d[u],At())}}}else if(i.nodeType===8)if(i.data===Ue)c.push({type:2,index:a});else{let d=-1;for(;(d=i.data.indexOf(ht,d+1))!==-1;)c.push({type:7,index:a}),d+=ht.length-1}a++}}static createElement(e,t){let r=_t.createElement("template");return r.innerHTML=e,r}};function xt(s,e,t=s,r){if(e===ct)return e;let i=r!==void 0?t._$Co?.[r]:t._$Cl,a=Rt(e)?void 0:e._$litDirective$;return i?.constructor!==a&&(i?._$AO?.(!1),a===void 0?i=void 0:(i=new a(s),i._$AT(s,t,r)),r!==void 0?(t._$Co??=[])[r]=i:t._$Cl=i),i!==void 0&&(e=xt(s,i._$AS(s,e.values),i,r)),e}var re=class{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){let{el:{content:t},parts:r}=this._$AD,i=(e?.creationScope??_t).importNode(t,!0);gt.currentNode=i;let a=gt.nextNode(),o=0,n=0,c=r[0];for(;c!==void 0;){if(o===c.index){let l;c.type===2?l=new Pt(a,a.nextSibling,this,e):c.type===1?l=new c.ctor(a,c.name,c.strings,this,e):c.type===6&&(l=new oe(a,this,e)),this._$AV.push(l),c=r[++n]}o!==c?.index&&(a=gt.nextNode(),o++)}return gt.currentNode=_t,i}p(e){let t=0;for(let r of this._$AV)r!==void 0&&(r.strings!==void 0?(r._$AI(e,r,t),t+=r.strings.length-2):r._$AI(e[t])),t++}},Pt=class s{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,r,i){this.type=2,this._$AH=_,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=r,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode,t=this._$AM;return t!==void 0&&e?.nodeType===11&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=xt(this,e,t),Rt(e)?e===_||e==null||e===""?(this._$AH!==_&&this._$AR(),this._$AH=_):e!==this._$AH&&e!==ct&&this._(e):e._$litType$!==void 0?this.$(e):e.nodeType!==void 0?this.T(e):Ur(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==_&&Rt(this._$AH)?this._$AA.nextSibling.data=e:this.T(_t.createTextNode(e)),this._$AH=e}$(e){let{values:t,_$litType$:r}=e,i=typeof r=="number"?this._$AC(e):(r.el===void 0&&(r.el=Et.createElement(Oe(r.h,r.h[0]),this.options)),r);if(this._$AH?._$AD===i)this._$AH.p(t);else{let a=new re(i,this),o=a.u(this.options);a.p(t),this.T(o),this._$AH=a}}_$AC(e){let t=De.get(e.strings);return t===void 0&&De.set(e.strings,t=new Et(e)),t}k(e){le(this._$AH)||(this._$AH=[],this._$AR());let t=this._$AH,r,i=0;for(let a of e)i===t.length?t.push(r=new s(this.O(At()),this.O(At()),this,this.options)):r=t[i],r._$AI(a),i++;i<t.length&&(this._$AR(r&&r._$AB.nextSibling,i),t.length=i)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){let r=Re(e).nextSibling;Re(e).remove(),e=r}}setConnected(e){this._$AM===void 0&&(this._$Cv=e,this._$AP?.(e))}},yt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,r,i,a){this.type=1,this._$AH=_,this._$AN=void 0,this.element=e,this.name=t,this._$AM=i,this.options=a,r.length>2||r[0]!==""||r[1]!==""?(this._$AH=Array(r.length-1).fill(new String),this.strings=r):this._$AH=_}_$AI(e,t=this,r,i){let a=this.strings,o=!1;if(a===void 0)e=xt(this,e,t,0),o=!Rt(e)||e!==this._$AH&&e!==ct,o&&(this._$AH=e);else{let n=e,c,l;for(e=a[0],c=0;c<a.length-1;c++)l=xt(this,n[r+c],t,c),l===ct&&(l=this._$AH[c]),o||=!Rt(l)||l!==this._$AH[c],l===_?e=_:e!==_&&(e+=(l??"")+a[c+1]),this._$AH[c]=l}o&&!i&&this.j(e)}j(e){e===_?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}},ie=class extends yt{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===_?void 0:e}},ae=class extends yt{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==_)}},se=class extends yt{constructor(e,t,r,i,a){super(e,t,r,i,a),this.type=5}_$AI(e,t=this){if((e=xt(this,e,t,0)??_)===ct)return;let r=this._$AH,i=e===_&&r!==_||e.capture!==r.capture||e.once!==r.once||e.passive!==r.passive,a=e!==_&&(r===_||i);i&&this.element.removeEventListener(this.name,this,r),a&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}},oe=class{constructor(e,t,r){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=r}get _$AU(){return this._$AM._$AU}_$AI(e){xt(this,e)}};var Or=ne.litHtmlPolyfillSupport;Or?.(Et,Pt),(ne.litHtmlVersions??=[]).push("3.3.3");var ze=(s,e,t)=>{let r=t?.renderBefore??e,i=r._$litPart$;if(i===void 0){let a=t?.renderBefore??null;r._$litPart$=i=new Pt(e.insertBefore(At(),a),a,void 0,t??{})}return i._$AI(s),i};var de=globalThis,B=class extends lt{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){let t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=ze(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return ct}};B._$litElement$=!0,B.finalized=!0,de.litElementHydrateSupport?.({LitElement:B});var zr=de.litElementPolyfillSupport;zr?.({LitElement:B});(de.litElementVersions??=[]).push("4.2.2");function K(s,e="Unknown error"){if(s instanceof Error)return s.message.trim()||s.name||e;if(typeof s=="string")return s.trim()||e;if(s&&typeof s=="object"){let t=s;if(typeof t.message=="string"&&t.message.trim())return t.message.trim();let r=t.error;if(r&&typeof r=="object"){let i=r.message;if(typeof i=="string"&&i.trim())return i.trim()}if(typeof r=="string"&&r.trim())return r.trim();if(typeof t.code=="string"&&t.code.trim())return t.code.trim();try{let i=JSON.stringify(s);if(i&&i!=="{}")return i}catch{}}return e}var Ge={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},We={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"},csv:{ext:"csv",mimeType:"text/csv;charset=utf-8"}};function Be(s){let e=String(s||"en").trim().toLowerCase().replace("_","-").split("-")[0];return Ge[e]||Ge.en}function Ke(s){return String(s||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function Gr(s,e="current",t="markdown",r=new Date){let a=We[t==="json"||t==="csv"?t:"markdown"],o=r.toISOString().slice(0,10),n=Ke(s),c=Ke(e);return`kraut-control-${n}-${c}-${o}.${a.ext}`}function Br(s,e="markdown"){let t=s,r=t?.response??t??{},i=e==="json"||e==="csv"?e:"markdown",a=We[i],o="";return i==="markdown"?o=String(r.content??r.markdown??""):i==="csv"?o=String(r.content??r.csv??""):o=`${JSON.stringify(r,null,2)}
`,{content:o,mimeType:a.mimeType,ext:a.ext}}function Kr({content:s,mimeType:e,filename:t}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let r=new Blob([s],{type:e}),i=URL.createObjectURL(r);try{let a=document.createElement("a");a.href=i,a.download=t,a.rel="noopener",a.style.display="none",document.body?.appendChild?.(a),a.click(),a.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(i),1e3):URL.revokeObjectURL?.(i)}}async function jt(s,{entityId:e,growboxName:t="Growbox",runSelection:r="current",format:i="markdown"}){if(!s||typeof s.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!e)throw new Error("Missing growbox status entity");let a=i==="json"||i==="csv"?i:"markdown",o=String(r||"current").trim(),n=o==="latest"||o==="all"||/^run-\d+$/i.test(o)?o:"current",c=await s.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:e},service_data:{run_selection:n,format:a,include_statistics:!0,include_timelapse:!1,save_to_file:!1},return_response:!0}),l=Br(c,a),h=Gr(t,n,a);return Kr({content:l.content,mimeType:l.mimeType,filename:h}),{filename:h,bytes:l.content.length}}var pe=class extends B{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=X`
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
  `}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){let r=this._langKey;this._hass=t;let i=this._resolvedLang();i!==r&&(this._langKey=i),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let r={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox);let i=await this._hass.callWS(r);if(t!==this._hydrateSeq)return;i?.found&&i.status_entity_id?(this._resolvedEntity=i.status_entity_id,this._hydrateRetryAfterMs=0,!this._resolvedName&&i.growbox&&(this._resolvedName=i.growbox)):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}async _handleDownload(t){let r=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!r)return;let i=Be(this._resolvedLang());this._busy=!0,this._statusText=i.busy,this._statusKind="";try{let a=await jt(this._hass,{entityId:r,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:t});this._statusText=i.done.replace("{filename}",a.filename),this._statusKind="is-ok"}catch(a){let o=K(a);this._statusText=`${i.error} ${o}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(t){let i=t.target?.value;(i==="current"||i==="latest"||i==="all")&&(this._scope=i)}render(){let t=Be(this._langKey),r=!!(this._config.entity||this._resolvedEntity),i=this._busy||!r;return p`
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
        ${this._statusText?p`<div class="dl-status ${this._statusKind}" role="status">
              ${this._statusText}
            </div>`:_}
      </ha-card>
    `}};V("kraut-control-report-download-card",pe);it({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, CSV).",preview:!0});var qe=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],Ve=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],Ze={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function Wr(s,e,t=1600){if(!Number.isFinite(s)||!Number.isFinite(e)||s<=0||e<=0)return{width:0,height:0};let r=Math.max(1,Math.round(t)),i=Math.max(s,e);if(i<=r)return{width:Math.round(s),height:Math.round(e)};let a=r/i;return{width:Math.max(1,Math.round(s*a)),height:Math.max(1,Math.round(e*a))}}function qr(s){let e=[];for(let r=0;r<s.length;r+=32768)e.push(String.fromCharCode(...s.subarray(r,r+32768)));return btoa(e.join(""))}async function Vr(s){if(typeof FileReader<"u")return await new Promise((r,i)=>{let a=new FileReader;a.onload=()=>{typeof a.result=="string"?r(a.result):i(new Error("Could not read image file."))},a.onerror=()=>i(new Error("Could not read image file.")),a.readAsDataURL(s)});let e=await s.arrayBuffer();return`data:${s.type||"image/jpeg"};base64,${qr(new Uint8Array(e))}`}function Qe(s){let e=/^data:([^;]*);base64,(.*)$/i.exec(s);return e?{mimeType:(e[1]||"image/jpeg").toLowerCase(),base64:e[2]}:{mimeType:"image/jpeg",base64:""}}function Zr(s){return new Promise((e,t)=>{let r=new Image;r.onload=()=>e(r),r.onerror=()=>t(new Error("Failed to decode image.")),r.src=s})}async function Je(s,e=1600,t=.84){if(!s||s.size<=0)throw new Error("Image file is empty.");if(s.type&&!s.type.toLowerCase().startsWith("image/"))throw new Error(`Unsupported file type (${s.type}).`);let r=await Vr(s),i=Qe(r);if(!i.base64)throw new Error("Image file could not be encoded.");if(typeof document<"u"&&typeof Image<"u")try{let a=await Zr(r),o=a.naturalWidth||a.width,n=a.naturalHeight||a.height,c=Wr(o,n,e);if(c.width>0&&c.height>0){let l=document.createElement("canvas");l.width=c.width,l.height=c.height;let h=l.getContext?.("2d");if(h){h.drawImage(a,0,0,c.width,c.height);let d=l.toDataURL("image/jpeg",t),u=Qe(d);if(u.base64&&u.mimeType==="image/jpeg")return{base64:u.base64,previewUrl:d,mimeType:"image/jpeg"}}}}catch{}if(s.size>2097152)throw new Error("Image exceeds the 2 MB upload limit.");return{base64:i.base64,previewUrl:r,mimeType:i.mimeType}}function zt(s){return .61094*Math.exp(17.625*s/(s+243.04))}function m(s,e=".",t=null){let r=Number(s);if(!Number.isFinite(r))return String(s??"");let i;if(t!==null)i=r.toFixed(t);else{let a=Math.round(r*10)/10;i=Number.isInteger(a)?String(a):a.toFixed(1)}return e&&e!=="."?i.replace(".",e):i}function he(s,e){return zt(s)*(e/100)*2166.74/(s+273.15)}function Qr(s,e,t){let i=he(s,e)*(t+273.15)/2166.74,a=zt(t);return Math.min(100,Math.max(1,i/a*100))}function Jr(s,e,t){if(s<=0||s<=e)return{tapL:t,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let r=Math.min(1,Math.max(0,e/s)),i=t*r,a=Math.max(0,t-i),o=Math.round(r*100);return{tapL:i,roL:a,tapPct:o,roPct:100-o,noRoNeeded:!1}}function $t(s,e,t){let r=Math.min(100,Math.max(.1,e)),i=s+t,a=zt(s)*(r/100),o=Math.max(0,zt(i)-a),n=Math.log(r/100)+17.625*s/(243.04+s),c=243.04*n/(17.625-n),l=i-c;return{leafTempC:i,leafVpd:o,dewPointC:c,spreadC:l}}function O(s,e,t){return!Array.isArray(e)||e.length<2||!Number.isFinite(s)?"badge-soft":s>=e[0]&&s<=e[1]?"badge-ok":s>=e[0]-t&&s<=e[1]+t?"badge-warn":"badge-danger"}function Ye(s,e,t,r,i,a,o){if(!o||!Array.isArray(e)||e.length<2||!Number.isFinite(s))return null;let n=`${m(e[0],a,r)}\u2013${m(e[1],a,r)} ${t}`.trim();return s<e[0]?{text:i.calc_tent_low.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:s>e[1]?{text:i.calc_tent_high.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:{text:i.calc_tent_in.replace("{tent}",o).replace("{band}",n),cls:"badge-ok"}}function Yr(s,e){return s<12?{cls:"badge-info",text:e.dli_bands.low}:s<=18?{cls:"badge-info",text:e.dli_bands.seedling}:s<=40?{cls:"badge-ok",text:e.dli_bands.veg}:s<=50?{cls:"badge-ok",text:e.dli_bands.flower}:{cls:"badge-warn",text:e.dli_bands.high}}function Xr(s,e){return s<.4?{cls:"badge-danger",text:e.vpd_bands.low}:s<=.8?{cls:"badge-info",text:e.vpd_bands.seedling}:s<=1.2?{cls:"badge-ok",text:e.vpd_bands.veg}:s<=1.6?{cls:"badge-ok",text:e.vpd_bands.flower}:{cls:"badge-warn",text:e.vpd_bands.high}}function ti(s,e){return s>=3?{cls:"badge-ok",text:e.mold_safe}:s>=2?{cls:"badge-warn",text:e.mold_watch}:{cls:"badge-danger",text:e.mold_risk}}function ei(s,e){return s>=75?{text:e.calc_night_risk,cls:"badge-danger"}:s>=62?{text:e.calc_night_watch,cls:"badge-warn"}:{text:e.calc_night_safe,cls:"badge-ok"}}function ri(s,e){return s>=1?{text:e.calc_intake_dry,cls:"badge-ok"}:s>.2?{text:e.calc_intake_marginal,cls:"badge-warn"}:{text:e.calc_intake_wet,cls:"badge-danger"}}function Xe(s,e,t){let r=e.ui,i=e.decimal_sep||".",a=e.number_locale||"en-US",o=s.dliMode==="dli_to_ppfd",n=o?s.targetDli:s.ppfd*s.hours*3600/1e6,c=o?Math.round(s.targetDli*1e6/(s.hours*3600)):s.ppfd,l=Math.round(c/.0185),h=$t(s.airTemp,s.rh,s.leafOffset),d=Qr(s.airTemp,s.rh,s.nightTemp),u=he(s.airTemp,s.rh),g=he(s.roomTemp,s.roomRh),f=u-g,y=Jr(s.tapEc,s.baseEc,s.mixLiters),w=y.noRoNeeded?r.calc_ro_none:r.calc_ro_ratio.replace("{tap}",String(y.tapPct)).replace("{ro}",String(y.roPct)).replace("{ec}",m(s.baseEc,i,2));return{sep:i,numLocale:a,isRev:o,dli:n,effPpfd:c,luxEst:l,luxStr:l.toLocaleString(a),dliState:Yr(n,r),dliTentBadge:Ye(n,t?.targets?.dli,"mol/m\xB2/d",0,r,i,t?.name),metrics:h,vpdState:Xr(h.leafVpd,r),moldState:ti(h.spreadC,r),vpdTentBadge:Ye(h.leafVpd,t?.targets?.vpd_kpa,"kPa",2,r,i,t?.name),nightRh:d,tentAh:u,roomAh:g,deltaAh:f,nightState:ei(d,r),intakeState:ri(f,r),ppm500:Math.round(s.ecVal*500),ppm640:Math.round(s.ecVal*640),ppm700:Math.round(s.ecVal*700),mix:y,mixNote:w}}function $(s){return String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function tt(s,e){if(!e||!s?.states)return null;let t=s.states[e];if(!t||t.state==="unavailable"||t.state==="unknown")return null;let r=Number(t.state);return Number.isFinite(r)?r:null}function tr(s,e){if(!e||!s?.states)return null;let t=s.states[e];return!t||t.state==="unavailable"||t.state==="unknown"?null:t.state==="on"}function er(s,e){if(!s)return null;let t=s.entities||{},r=s.snapshot||{},i=tt(e,t.temp)??(Number.isFinite(r.air_temp_c)?Number(r.air_temp_c):null),a=tt(e,t.rh)??(Number.isFinite(r.rh_pct)?Number(r.rh_pct):null),o=tt(e,t.vpd),n=tt(e,t.dp_spread),c=tr(e,t.condensation_risk),l=tt(e,t.dli),h=tt(e,t.ppfd)??(Number.isFinite(r.ppfd)?Number(r.ppfd):null),d=tr(e,t.drying_eq),u=tt(e,t.room_temp)??(Number.isFinite(r.room_temp_c)?Number(r.room_temp_c):null),g=tt(e,t.room_rh)??(Number.isFinite(r.room_rh_pct)?Number(r.room_rh_pct):null),y=(t.status&&e?.states?e.states[t.status]:void 0)?.attributes?.is_lights_on,w=typeof y=="boolean"?y:typeof s.is_lights_on=="boolean"?s.is_lights_on:!0,M=w?Number.isFinite(s.day_leaf_offset_c)?Number(s.day_leaf_offset_c):-1.5:Number.isFinite(s.night_leaf_offset_c)?Number(s.night_leaf_offset_c):0,F=Number.isFinite(r.leaf_offset_c)?Number(r.leaf_offset_c):M,A=n!==null?n:i!==null&&a!==null&&a>0?$t(i,a,F).spreadC:null,T=(Array.isArray(t.zones)?t.zones:[]).map(S=>({name:S.name,substrate:S.substrate,vwc:tt(e,S.vwc),ec:tt(e,S.ec),ph:tt(e,S.ph),waterTemp:tt(e,S.water_temp)})),D=(Array.isArray(t.jars)?t.jars:[]).map(S=>({name:S.name,rh:tt(e,S.rh),burpThreshold:S.burp_threshold??64}));return{temp:i,rh:a,vpd:o,dpSpread:A,condRisk:c,dli:l,ppfd:h,dryingEq:d,roomTemp:u,roomRh:g,isLightsOn:w,leafOffset:F,hoursOn:s.targets?.hours_on??r.hours_on??null,zones:T,jars:D,tentName:s.name}}function Gt(s){return p`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${s.label}</span>
        <span class="badge ${s.cls}">${s.valStr}</span>
      </div>
      ${s.targetStr?p`<div class="hint">${s.targetStr}</div>`:_}
    </div>
  `}function ii(s,e){return!Array.isArray(e)||e.length<2||!Number.isFinite(s)?"badge-soft":s>e[1]+5?"badge-danger":s>e[1]?"badge-warn":s>=e[0]?"badge-ok":"badge-soft"}function rr(s,e,t,r){if(!s||!e)return _;let i=s.targets||{},a=e.isLightsOn===!1&&i.night_temp_c?i.night_temp_c:i.day_temp_c,o=[];if(e.temp!==null){let l=a?`${t.live_target_prefix}: ${m(a[0],r,1)}\u2013${m(a[1],r,1)} \xB0C`:"";o.push({label:t.calc_air_temp.replace(" (\xB0C)",""),valStr:`${m(e.temp,r,1)} \xB0C`,targetStr:l,cls:O(e.temp,a,1.5)})}if(e.rh!==null){let l=i.rh_pct,h=Number.isFinite(i.max_rh_pct)&&e.rh>Number(i.max_rh_pct)?"badge-danger":O(e.rh,l,5),d=l?`${t.live_target_prefix}: ${m(l[0],r,0)}\u2013${m(l[1],r,0)}%`:"";o.push({label:t.col_rh,valStr:`${m(e.rh,r,0)}%`,targetStr:d,cls:h})}if(e.vpd!==null){let l=i.vpd_kpa,h=l?`${t.live_target_prefix}: ${m(l[0],r,2)}\u2013${m(l[1],r,2)} kPa`:"";o.push({label:t.col_vpd,valStr:`${m(e.vpd,r,2)} kPa`,targetStr:h,cls:O(e.vpd,l,.2)})}if(e.dpSpread!==null){let l=i.dp_spread_c??2.5,h=e.dpSpread>=l?"badge-ok":e.dpSpread>=l-.8?"badge-warn":"badge-danger";o.push({label:t.calc_dp_spread,valStr:`${m(e.dpSpread,r,1)} \xB0C`,targetStr:`${t.live_target_prefix}: \u2265 ${m(l,r,1)} \xB0C`,cls:h})}if(e.dli!==null){let l=i.dli,h=l?`${t.live_target_prefix}: ${m(l[0],r,0)}\u2013${m(l[1],r,0)}`:"";o.push({label:t.col_dli,valStr:`${m(e.dli,r,1)} mol/m\xB2/d`,targetStr:h,cls:ii(e.dli,l)})}if(e.ppfd!==null){let l=i.ppfd,h=l?`${t.live_target_prefix}: ${l[0]}\u2013${l[1]}`:"";o.push({label:t.col_ppfd,valStr:`${Math.round(e.ppfd)} \xB5mol`,targetStr:h,cls:O(e.ppfd,l,100)})}let n=[];for(let l of e.zones){if(l.vwc!==null&&n.push({label:`${l.name} \xB7 VWC`,valStr:`${m(l.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),l.ph!==null){let h=l.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];n.push({label:`${l.name} \xB7 pH`,valStr:m(l.ph,r,2),targetStr:`${t.live_target_prefix}: ${m(h[0],r,1)}\u2013${m(h[1],r,1)}`,cls:O(l.ph,h,.3)})}l.ec!==null&&n.push({label:`${l.name} \xB7 EC`,valStr:`${m(l.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"}),l.waterTemp!==null&&n.push({label:`${l.name} \xB7 H\u2082O`,valStr:`${m(l.waterTemp,r,1)} \xB0C`,targetStr:`${t.live_target_prefix}: 18\u201322 \xB0C`,cls:O(l.waterTemp,[18,22],2)})}let c=[];s.phase==="drying"&&e.dryingEq!==null&&c.push({label:"60/60",valStr:e.dryingEq?t.live_eq_ready:t.live_eq_pending,targetStr:"",cls:e.dryingEq?"badge-ok":"badge-soft"});for(let l of e.jars)if(l.rh!==null){let h=l.rh>=l.burpThreshold?"badge-danger":O(l.rh,[58,62],2),d=l.rh>=l.burpThreshold?t.live_burp_due:t.live_jar_ok;c.push({label:l.name,valStr:`${m(l.rh,r,1)}%`,targetStr:d,cls:h})}return!o.length&&!n.length&&!c.length?_:p`
    <div class="live-box">
      <div class="panel-title" style="margin-bottom: 8px;">
        ⚡ ${t.live_now_title.replace("{tent}",s.name)}
      </div>
      ${o.length?p`<div class="live-grid">${o.map(Gt)}</div>`:_}
      ${n.length?p`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_substrate_title}
            </div>
            <div class="live-grid">${n.map(Gt)}</div>
          `:_}
      ${c.length?p`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_postharvest_title}
            </div>
            <div class="live-grid">${c.map(Gt)}</div>
          `:_}
    </div>
  `}function ir(s,e,t,r,i){if(!s||!e)return _;let a=Ze[t]||"light_heat",o=s.targets||{},n=e.isLightsOn===!1&&o.night_temp_c?o.night_temp_c:o.day_temp_c,c=[];if(a==="light_heat")e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${m(e.temp,i,1)} \xB0C`,targetStr:"",cls:O(e.temp,n,1.5)}),e.vpd!==null&&c.push({label:r.col_vpd,valStr:`${m(e.vpd,i,2)} kPa`,targetStr:"",cls:O(e.vpd,o.vpd_kpa,.2)}),e.ppfd!==null?c.push({label:r.col_ppfd,valStr:`${Math.round(e.ppfd)} \xB5mol`,targetStr:"",cls:O(e.ppfd,o.ppfd,100)}):e.dli!==null&&c.push({label:r.col_dli,valStr:`${m(e.dli,i,1)} mol/m\xB2/d`,targetStr:"",cls:O(e.dli,o.dli,5)});else if(a==="nutrients_vpd"){e.vpd!==null&&c.push({label:r.col_vpd,valStr:`${m(e.vpd,i,2)} kPa`,targetStr:"",cls:O(e.vpd,o.vpd_kpa,.2)});for(let l of e.zones){if(l.ph!==null){let h=l.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];c.push({label:`${l.name} \xB7 pH`,valStr:m(l.ph,i,2),targetStr:"",cls:O(l.ph,h,.3)})}l.ec!==null&&c.push({label:`${l.name} \xB7 EC`,valStr:`${m(l.ec,i,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(a==="mold"){if(e.rh!==null){let l=Number.isFinite(o.max_rh_pct)&&e.rh>Number(o.max_rh_pct)?"badge-danger":O(e.rh,o.rh_pct,5);c.push({label:r.col_rh,valStr:`${m(e.rh,i,0)}%`,targetStr:"",cls:l})}if(e.dpSpread!==null){let l=o.dp_spread_c??2.5;c.push({label:r.calc_dp_spread,valStr:`${m(e.dpSpread,i,1)} \xB0C`,targetStr:"",cls:e.dpSpread>=l?"badge-ok":"badge-danger"})}e.condRisk!==null&&c.push({label:"Dew / Mold",valStr:e.condRisk?r.condensation_on:r.condensation_off,targetStr:"",cls:e.condRisk?"badge-danger":"badge-ok"})}else if(a==="roots"){for(let l of e.zones)l.vwc!==null&&c.push({label:`${l.name} \xB7 VWC`,valStr:`${m(l.vwc,i,1)}%`,targetStr:"",cls:"badge-soft"}),l.waterTemp!==null&&c.push({label:`${l.name} \xB7 H\u2082O`,valStr:`${m(l.waterTemp,i,1)} \xB0C`,targetStr:"",cls:O(l.waterTemp,[18,22],2)});!c.length&&e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${m(e.temp,i,1)} \xB0C`,targetStr:"",cls:O(e.temp,n,1.5)})}else a==="pests"&&(e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${m(e.temp,i,1)} \xB0C`,targetStr:"",cls:O(e.temp,n,1.5)}),e.rh!==null&&c.push({label:r.col_rh,valStr:`${m(e.rh,i,0)}%`,targetStr:"",cls:O(e.rh,o.rh_pct,5)}));return c.length?p`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${r.live_diag_title.replace("{tent}",s.name)}
      </div>
      <div class="live-grid">${c.map(Gt)}</div>
    </div>
  `:_}var ar=X`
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
`;var sr={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},Kt=s=>(...e)=>({_$litDirective$:s,values:e}),Bt=class{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,r){this._$Ct=e,this._$AM=t,this._$Ci=r}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}};var ft=class extends Bt{constructor(e){if(super(e),this.it=_,e.type!==sr.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===_||e==null)return this._t=void 0,this.it=e;if(e===ct)return e;if(typeof e!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;let t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}};ft.directiveName="unsafeHTML",ft.resultType=1;var dt=Kt(ft);var or=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function ue(s){return or[s%or.length]}function pt(s,e,t){return Math.min(t,Math.max(e,s))}function ai(s){let e=String(s||"").split("/")[0].split("(")[0].trim();return e.length>13?`${e.slice(0,12)}\u2026`:e}function nr({phases:s,metric:e="vpd",lang:t="en",sep:r=".",activePhase:i=null,activeEntries:a=null,live:o=null,liveEntries:n=null,t:c={}}){let l=Array.isArray(s)?s:[];if(l.length===0)return"";let h=640,d=204,u=44,g=16,f=16,y=40,w=h-u-g,M=d-f-y,F=w/l.length,A={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},T=A[e]||A.vpd,D=v=>u+F*(v+.5),S=v=>f+M*(1-(pt(v,T.min,T.max)-T.min)/(T.max-T.min)),ot=T.ticks.map(v=>{let L=S(v).toFixed(1);return`
        <line x1="${u}" y1="${L}" x2="${h-g}" y2="${L}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${u-6}" y="${(Number(L)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${$(m(v,r,e==="vpd"?1:0))}</text>
      `}).join(""),R=new Set;if(Array.isArray(a)&&a.length>0)for(let v of a)v?.phase&&R.add(v.phase);else i&&R.add(i);let k=l.map((v,L)=>{if(!R.has(v.phase))return"";let E=(u+F*L+2).toFixed(1),P=Math.max(4,F-4).toFixed(1);return`<rect x="${E}" y="${f}" width="${P}" height="${M}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),x=(v,L,E,P=0,q=10)=>{let z=[],rt=[];for(let C=0;C<l.length;C++){let G=v(l[C]);if(!Array.isArray(G)||G.length<2)continue;let Y=D(C)+P,St=S(G[1]),Lt=S(G[0]);z.push({x:Y,yHi:St,yLo:Lt});let qt=Math.max(3,Lt-St),Tr=`${l[C].names?.[t]||l[C].names?.en||l[C].phase}: ${m(G[0],r,T.dec)}\u2013${m(G[1],r,T.dec)} ${T.unit}`;rt.push(`<rect x="${(Y-q/2).toFixed(1)}" y="${St.toFixed(1)}" width="${q}" height="${qt.toFixed(1)}" rx="3" fill="${L}" stroke="${E}" stroke-width="1.2"><title>${$(Tr)}</title></rect>`)}let nt="";if(z.length>=2){let C=z.map(Y=>`${Y.x.toFixed(1)},${Y.yHi.toFixed(1)}`).join(" "),G=[...z].reverse().map(Y=>`${Y.x.toFixed(1)},${Y.yLo.toFixed(1)}`).join(" ");nt=`<polygon points="${C} ${G}" fill="${L}" fill-opacity="0.28" />`}return`${nt}${rt.join("")}`},H="",b=[];if(e==="temp")H+=x(v=>v.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),H+=x(v=>v.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),b=[{color:"rgba(255, 152, 0, 0.85)",label:c.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:c.chart_night_temp||"Night \xB0C"}];else if(e==="rh"){H+=x(L=>L.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let v=l.map((L,E)=>Number.isFinite(L.hard_max_rh_pct)?`${D(E).toFixed(1)},${S(L.hard_max_rh_pct).toFixed(1)}`:null).filter(L=>!!L);v.length>=2&&(H+=`<polyline points="${v.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),b=[{color:"rgba(33, 150, 243, 0.85)",label:c.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:c.chart_rh_cap||"Max RH cap",dashed:!0}]}else e==="dli"?(H+=x(v=>v.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),b=[{color:"rgba(230, 162, 0, 0.92)",label:c.chart_target_band||"Target band"}]):(H+=x(v=>v.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),b=[{color:"rgba(76, 175, 80, 0.88)",label:c.chart_target_band||"Target band"}]);let U="",I=[];if(Array.isArray(n)&&n.length>0)n.forEach((v,L)=>{let E=v?.phase?l.findIndex(q=>q.phase===v.phase):-1,P=v?.live?.[T.key];E>=0&&typeof P=="number"&&Number.isFinite(P)&&I.push({name:v.name||c.chart_live_marker||"Live",phaseIdx:E,val:P,color:ue(L)})});else{let v=i?l.findIndex(E=>E.phase===i):-1,L=o?.[T.key];v>=0&&typeof L=="number"&&Number.isFinite(L)&&I.push({name:o?.tentName||c.chart_live_marker||"Live",phaseIdx:v,val:L,color:ue(0)})}let N=new Map;for(let v of I){let L=N.get(v.phaseIdx)||[];L.push(v),N.set(v.phaseIdx,L)}for(let v of N.values()){let L=Math.min(16,(F-10)/Math.max(1,v.length));v.forEach((E,P)=>{let q=(P-(v.length-1)/2)*L,z=D(E.phaseIdx)+q,rt=S(E.val),nt=`${m(E.val,r,T.dec)} ${T.unit}`,G=rt<f+22||v.length>1&&P%2===1?Math.min(f+M-4,rt+16):Math.max(f+10,rt-10);U+=`
        <g>
          <title>${$(E.name)}: ${$(nt)}</title>
          <circle cx="${z.toFixed(1)}" cy="${rt.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${E.color}" stroke-width="2.5" />
          <circle cx="${z.toFixed(1)}" cy="${rt.toFixed(1)}" r="2.6" fill="${E.color}" />
          <text x="${z.toFixed(1)}" y="${G.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(nt)}</text>
        </g>
      `,b.push({color:E.color,label:E.name,dot:!0})})}let J=l.map((v,L)=>{let E=v.names?.[t]||v.names?.en||v.phase,P=ai(E),q=R.has(v.phase);return`<text x="${D(L).toFixed(1)}" y="${d-22}" text-anchor="middle" font-size="10" font-weight="${q?"700":"500"}" fill="${q?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${$(E)}</title>${$(P)}</text>`}).join(""),et=b.map(v=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${v.dot?"chart-swatch-dot":""} ${v.dashed?"chart-swatch-dashed":""}" style="--swatch: ${v.color};"></span>
          ${$(v.label)}
        </span>
      `).join(""),W=`${c.chart_phase_title||"Phase targets"} (${T.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${h} ${d}" role="img" aria-label="${$(W)}">
        ${ot}
        ${k}
        ${H}
        ${U}
        ${J}
        <text x="${u}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${$(T.unit)}</text>
      </svg>
      <div class="chart-legend">${et}</div>
    </div>
  `}function lr({airTemp:s,rh:e,leafOffset:t,sep:r=".",live:i=null,tentName:a=null,t:o={}}){let S=12.363636363636363,ot=(C,G)=>C<.4||G<2?"rgba(244, 67, 54, 0.34)":C<=.8?"rgba(33, 150, 243, 0.32)":C<=1.2?"rgba(76, 175, 80, 0.36)":C<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",R="";for(let C=0;C<11;C++){let G=85-(C+.5)*5;for(let Y=0;Y<10;Y++){let St=14+(Y+.5)*2,Lt=$t(St,G,t),qt=(36+Y*31.4).toFixed(1),ke=(12+C*S).toFixed(1);R+=`<rect x="${qt}" y="${ke}" width="${(31.4+.4).toFixed(1)}" height="${(S+.4).toFixed(1)}" fill="${ot(Lt.leafVpd,Lt.spreadC)}" />`}}let k=C=>36+(pt(C,14,34)-14)/20*314,x=C=>12+(1-(pt(C,30,85)-30)/55)*136,H=[14,18,22,26,30,34].map(C=>`<text x="${k(C).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}\xB0</text>`).join(""),b=[30,50,70,85].map(C=>`<text x="31" y="${(x(C)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}%</text>`).join(""),U=a||o.chart_live_marker||"Live",I="",N=i?.temp,J=i?.rh,et=typeof N=="number"&&Number.isFinite(N)&&typeof J=="number"&&Number.isFinite(J);if(et){let C=k(N).toFixed(1),G=x(J).toFixed(1);I=`<circle cx="${C}" cy="${G}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${$(U)}: ${$(m(N,r,1))} \xB0C / ${$(m(J,r,0))}%</title></circle>`}let W=k(s),v=x(e),L=$t(s,e,t),E=`${m(L.leafVpd,r,2)} kPa`,P=54,q=W+8+P>350?W-8-P:W+8,z=pt(v-9,14,130),nt=[{color:"rgba(244, 67, 54, 0.55)",label:o.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:o.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:o.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:o.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:o.chart_vpd_high||">1.6"},...et?[{color:"var(--primary-color, #03a9f4)",label:U,dot:!0}]:[]].map(C=>`<span class="chart-legend-item"><span class="chart-swatch ${C.dot?"chart-swatch-dot":""}" style="--swatch: ${C.color};"></span>${$(C.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${$(o.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${R}
        <line x1="${W.toFixed(1)}" y1="12" x2="${W.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${v.toFixed(1)}" x2="350" y2="${v.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${I}
        <circle cx="${W.toFixed(1)}" cy="${v.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${q.toFixed(1)}" y="${z.toFixed(1)}" width="${P}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(q+P/2).toFixed(1)}" y="${(z+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(E)}</text>
        ${H}
        ${b}
      </svg>
      <div class="chart-legend">${nt}</div>
    </div>
  `}function cr({dli:s,targetBand:e=null,liveDli:t=null,tentName:r=null,sep:i=".",t:a={}}){let f=R=>10+pt(R,0,60)/60*340,y=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],w=y.map(R=>{let k=f(R.from),x=f(R.to)-k;return`<rect x="${k.toFixed(1)}" y="24" width="${x.toFixed(1)}" height="16" fill="${R.color}" />`}).join(""),M="";if(Array.isArray(e)&&e.length>=2){let R=f(e[0]),k=f(e[1]);M=`<rect x="${R.toFixed(1)}" y="22" width="${Math.max(4,k-R).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let F=r||a.chart_live_marker||"Live",A="",T=typeof t=="number"&&Number.isFinite(t);T&&(A=`<circle cx="${f(t).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${$(F)}: ${$(m(t,i,1))} mol/m\xB2/d</title></circle>`);let D=f(s),S=`${m(s,i,1)} mol/m\xB2/d`,ot=T?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${$(F)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${$(a.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${w}</g>
        ${y.map(R=>`<text x="${((f(R.from)+f(R.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${R.label}</text>`).join("")}
        ${M}
        ${A}
        <line x1="${D.toFixed(1)}" y1="19" x2="${D.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${D.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${pt(D,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${$(S)}</text>
      </svg>
      ${ot}
    </div>
  `}function dr({dayRh:s,nightRh:e,tentAh:t,roomAh:r,sep:i=".",t:a={}}){let d=S=>82-pt(S,0,100)/100*64,u=e>=75?"rgba(244, 67, 54, 0.72)":e>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",g=d(70),f=Math.max(20,t*1.15,r*1.15),y=S=>82-pt(S,0,f)/f*64,w=t-r,M=w>=1?"rgba(76, 175, 80, 0.72)":w>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",F=Math.max(2,82-d(s)),A=Math.max(2,82-d(e)),T=Math.max(2,82-y(t)),D=Math.max(2,82-y(r));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${$(a.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${$(a.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${g.toFixed(1)}" x2="164" y2="${g.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(g-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${d(s).toFixed(1)}" width="36" height="${F.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(d(s)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(m(s,i,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(a.chart_day_short||"Day")}</text>
        <rect x="98" y="${d(e).toFixed(1)}" width="36" height="${A.toFixed(1)}" rx="4" fill="${u}" />
        <text x="116" y="${(d(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(m(e,i,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(a.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${$(a.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${y(t).toFixed(1)}" width="36" height="${T.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(y(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(m(t,i,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(a.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${y(r).toFixed(1)}" width="36" height="${D.toFixed(1)}" rx="4" fill="${M}" />
        <text x="296" y="${(y(r)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(m(r,i,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(a.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function pr({substrates:s,lang:e="en",sep:t=".",activeSub:r=null,activeEntries:i=null,liveZones:a=null,t:o={}}){let n=Array.isArray(s)?s:[];if(n.length===0)return"";let c=640,l=30,h=152,d=20,u=14,g=24,f=u+n.length*l+g,y=c-h-d,w=k=>h+pt(k,0,100)/100*y,M=new Set;if(Array.isArray(i)&&i.length>0){for(let k of i)if(Array.isArray(k?.substrates))for(let x of k.substrates)M.add(x)}else r&&M.add(r);let F=Array.isArray(a)?a:[],A=[0,25,50,75,100].map(k=>{let x=w(k).toFixed(1);return`
        <line x1="${x}" y1="${u}" x2="${x}" y2="${f-g}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${x}" y="${f-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${k}%</text>
      `}).join(""),T=[],D=0,S=n.map((k,x)=>{let H=u+x*l,b=M.has(k.substrate),U=k.names?.[e]||k.names?.en||k.substrate,I=Array.isArray(k.veg_vwc_pct)?k.veg_vwc_pct:[0,0],N=Array.isArray(k.flower_vwc_pct)?k.flower_vwc_pct:[0,0],J=w(I[0]),et=Math.max(4,w(I[1])-J),W=w(N[0]),v=Math.max(4,w(N[1])-W),L=F.filter(P=>P.substrate===k.substrate&&typeof P.vwc=="number"&&Number.isFinite(P.vwc)),E=L.map((P,q)=>{let z=ue(D++),rt=P.label||P.name||o.chart_live_marker||"Live";T.push({color:z,label:rt,dot:!0});let nt=w(P.vwc).toFixed(1),C=L.length>1?(q-(L.length-1)/2)*5:0,G=(H+l/2+C).toFixed(1);return`<circle cx="${nt}" cy="${G}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${z}" stroke-width="2.2"><title>${$(rt)}: ${$(m(P.vwc,t,1))}% VWC</title></circle>`}).join("");return`
        ${b?`<rect x="2" y="${H+2}" width="${c-4}" height="${l-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${h-8}" y="${H+18}" text-anchor="end" font-size="10.5" font-weight="${b?"700":"500"}" fill="${b?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${$(U)}</text>
        <rect x="${J.toFixed(1)}" y="${H+6}" width="${et.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${$(o.chart_vwc_veg||"Veg VWC")}: ${$(m(I[0],t))}\u2013${$(m(I[1],t))}%</title></rect>
        <rect x="${W.toFixed(1)}" y="${H+16}" width="${v.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${$(o.chart_vwc_flower||"Flower VWC")}: ${$(m(N[0],t))}\u2013${$(m(N[1],t))}%</title></rect>
        ${E}
      `}).join(""),R=[{color:"rgba(76, 175, 80, 0.72)",label:o.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:o.chart_vwc_flower||"Flower VWC"},...T].map(k=>`<span class="chart-legend-item"><span class="chart-swatch ${k.dot?"chart-swatch-dot":""}" style="--swatch: ${k.color};"></span>${$(k.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${c} ${f}" role="img" aria-label="${$(o.chart_vwc_title||"Substrate VWC corridors")}">
        ${A}
        ${S}
      </svg>
      <div class="chart-legend">${R}</div>
    </div>
  `}function hr({loc:s,inputs:e,activeCtx:t,hasLive:r,calcDirty:i,live:a,callbacks:o}){let n=s.ui,c=Xe(e,s,t),{sep:l,isRev:h,metrics:d,mix:u}=c,g=t?.name||null,f=cr({dli:c.dli,targetBand:t?.targets?.dli,liveDli:a?.dli,tentName:g,sep:l,t:n}),y=lr({airTemp:e.airTemp,rh:e.rh,leafOffset:e.leafOffset,sep:l,live:a,tentName:g,t:n}),w=dr({dayRh:e.rh,nightRh:c.nightRh,tentAh:c.tentAh,roomAh:c.roomAh,sep:l,t:n}),M=A=>T=>{let D=T.target;if(!D)return;let S=Number(D.value);Number.isFinite(S)&&o.onSliderInput(A,S)},F=t?.name?` (${t.name})`:"";return p`
    <div data-calc-toolbar>
      ${r&&i?p`
            <div class="calc-toolbar">
              <button
                type="button"
                class="mini-btn"
                id="btn-reset-live"
                @click=${()=>o.onResetLive()}
              >
                ↺ ${n.calc_reset_live||"Reset to live values"}${F}
              </button>
            </div>
          `:_}
    </div>
    <div class="calc-grid">
      <div class="panel-card">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${n.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${h?"":"active"}"
              aria-pressed=${h?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>o.onSelectDliMode("ppfd_to_dli")}
            >
              ${n.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${h?"active":""}"
              aria-pressed=${h?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>o.onSelectDliMode("dli_to_ppfd")}
            >
              ${n.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="preset-row">
          ${[12,18,20].map(A=>{let T=A===12?n.calc_preset_12:A===18?n.calc_preset_18:n.calc_preset_20;return p`
              <button
                type="button"
                class="mini-btn ${e.hours===A?"active":""}"
                aria-pressed=${e.hours===A?"true":"false"}
                data-hours=${A}
                @click=${()=>o.onSelectHoursPreset(A)}
              >
                ${T}
              </button>
            `})}
        </div>
        ${h?p`
              <label class="slider-row" for="in-target-dli">
                <span>${n.calc_target_dli}</span>
                <strong id="out-target-dli">
                  ${m(e.targetDli,l,0)} mol/m²/d
                </strong>
              </label>
              <input
                id="in-target-dli"
                type="range"
                min="10"
                max="60"
                step="1"
                .value=${String(e.targetDli)}
                @input=${M("targetDli")}
              />
            `:p`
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
                @input=${M("ppfd")}
              />
            `}
        <label class="slider-row" for="in-hours">
          <span>${n.calc_hours}</span>
          <strong id="out-hours">${m(e.hours,l)} h</strong>
        </label>
        <input
          id="in-hours"
          type="range"
          min="6"
          max="24"
          step="1"
          .value=${String(e.hours)}
          @input=${M("hours")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${h?n.calc_req_ppfd:n.calc_dli_out}</div>
            <div class="metric-value" id="out-dli">
              ${h?p`${c.effPpfd} <small>µmol/m²/s</small>`:p`${m(c.dli,l,1)} <small>mol/m²/d</small>`}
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
          ${c.dliTentBadge?p`<span id="out-dli-tent-badge" class="badge ${c.dliTentBadge.cls}">
                ${c.dliTentBadge.text}
              </span>`:_}
        </div>
        <div data-chart-slot="dli">${dt(f)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_vpd_title}</div>
        <label class="slider-row" for="in-air-temp">
          <span>${n.calc_air_temp}</span>
          <strong id="out-air-temp">${m(e.airTemp,l,1)} °C</strong>
        </label>
        <input
          id="in-air-temp"
          type="range"
          min="14"
          max="34"
          step="0.5"
          .value=${String(e.airTemp)}
          @input=${M("airTemp")}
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
          @input=${M("rh")}
        />
        <label class="slider-row" for="in-leaf-offset">
          <span>${n.calc_leaf_offset}</span>
          <strong id="out-leaf-offset">
            ${e.leafOffset>0?"+":""}${m(e.leafOffset,l,1)} °C
          </strong>
        </label>
        <input
          id="in-leaf-offset"
          type="range"
          min="-3"
          max="1"
          step="0.5"
          .value=${String(e.leafOffset)}
          @input=${M("leafOffset")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_vpd}</div>
            <div class="metric-value" id="out-vpd">
              ${m(d.leafVpd,l,2)} <small>kPa</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_temp}</div>
            <div class="metric-value" id="out-leaf-temp">
              ${m(d.leafTempC,l,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dew_point}</div>
            <div class="metric-value" id="out-dp">
              ${m(d.dewPointC,l,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dp_spread}</div>
            <div class="metric-value" id="out-spread">
              ${m(d.spreadC,l,1)} <small>°C</small>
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
          ${c.vpdTentBadge?p`<span id="out-vpd-tent-badge" class="badge ${c.vpdTentBadge.cls}">
                ${c.vpdTentBadge.text}
              </span>`:_}
        </div>
        <div data-chart-slot="vpd">${dt(y)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_night_title}</div>
        <label class="slider-row" for="in-night-temp">
          <span>${n.calc_night_temp}</span>
          <strong id="out-night-temp">${m(e.nightTemp,l,1)} °C</strong>
        </label>
        <input
          id="in-night-temp"
          type="range"
          min="14"
          max="26"
          step="0.5"
          .value=${String(e.nightTemp)}
          @input=${M("nightTemp")}
        />
        <label class="slider-row" for="in-room-temp">
          <span>${n.calc_room_temp}</span>
          <strong id="out-room-temp">${m(e.roomTemp,l,1)} °C</strong>
        </label>
        <input
          id="in-room-temp"
          type="range"
          min="12"
          max="30"
          step="0.5"
          .value=${String(e.roomTemp)}
          @input=${M("roomTemp")}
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
          @input=${M("roomRh")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_night_rh_out}</div>
            <div class="metric-value" id="out-night-rh">
              ${m(c.nightRh,l,1)} <small>%</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_delta_ah}</div>
            <div class="metric-value" id="out-delta-ah">
              ${c.deltaAh>=0?"+":""}${m(c.deltaAh,l,1)}
              <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tent_ah}</div>
            <div class="metric-value" id="out-tent-ah">
              ${m(c.tentAh,l,1)} <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_room_ah}</div>
            <div class="metric-value" id="out-room-ah">
              ${m(c.roomAh,l,1)} <small>g/m³</small>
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
        <div data-chart-slot="night">${dt(w)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_ec_title}</div>
        <label class="slider-row" for="in-ec">
          <span>${n.calc_ec_in}</span>
          <strong id="out-ec">${m(e.ecVal,l,2)} mS/cm</strong>
        </label>
        <input
          id="in-ec"
          type="range"
          min="0"
          max="3.2"
          step="0.05"
          .value=${String(e.ecVal)}
          @input=${M("ecVal")}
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
          <strong id="out-tap-ec">${m(e.tapEc,l,2)} mS/cm</strong>
        </label>
        <input
          id="in-tap-ec"
          type="range"
          min="0.1"
          max="1.5"
          step="0.05"
          .value=${String(e.tapEc)}
          @input=${M("tapEc")}
        />
        <label class="slider-row" for="in-base-ec">
          <span>${n.calc_base_ec}</span>
          <strong id="out-base-ec">${m(e.baseEc,l,2)} mS/cm</strong>
        </label>
        <input
          id="in-base-ec"
          type="range"
          min="0.05"
          max="0.8"
          step="0.05"
          .value=${String(e.baseEc)}
          @input=${M("baseEc")}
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
          @input=${M("mixLiters")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tap_out}</div>
            <div class="metric-value" id="out-tap-l">
              ${m(u.tapL,l,1)} <small>L</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_ro_out}</div>
            <div class="metric-value" id="out-ro-l">
              ${m(u.roL,l,1)} <small>L</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-mix-badge" class="badge badge-ok">${c.mixNote}</span>
        </div>
      </div>
    </div>
  `}function si({loc:s,handbookMode:e,search:t}){let r=t.trim().toLowerCase();if(e==="glossary"){let o=Array.isArray(s.glossary)?s.glossary:[];return{matched:(r?o.filter(c=>[c.term,c.def,c.cat].join(" ").toLowerCase().includes(r)):o).length,total:o.length}}let i=Array.isArray(s.chapters)?s.chapters:[];return{matched:(r?i.filter(o=>[o.num,o.title,o.keywords||"",...o.points||[]].join(" ").toLowerCase().includes(r)):i).length,total:i.length}}function ur({loc:s,handbookMode:e,search:t,docsUrl:r,callbacks:i}){let a=s.ui,o=e==="glossary",n=o?a.glossary_search_placeholder:a.search_placeholder,c=s.glossary_file||"glossary.md",l=t.trim().toLowerCase(),h=si({loc:s,handbookMode:e,search:t}),d;if(o){let g=(Array.isArray(s.glossary)?s.glossary:[]).filter(f=>l?[f.term,f.def,f.cat].join(" ").toLowerCase().includes(l):!0);d=g.length>0?g.map(f=>p`
              <div class="chapter-card">
                <div class="chapter-head">
                  <strong>${f.term}</strong>
                  <span class="badge badge-soft">${f.cat}</span>
                </div>
                <p class="hint" style="margin: 4px 0 6px;">${f.def}</p>
                <a
                  class="link-btn"
                  href=${r(f.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${a.read_chapter} ↗</a
                >
              </div>
            `):p`<p class="hint">${a.no_glossary_matches}</p>`}else{let g=(Array.isArray(s.chapters)?s.chapters:[]).filter(f=>l?[f.num,f.title,f.keywords||"",...f.points||[]].join(" ").toLowerCase().includes(l):!0);d=g.length>0?g.map(f=>p`
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${f.num}</span>
                    <strong>${f.title}</strong>
                  </span>
                </div>
                <ul class="clean-list">
                  ${(f.points||[]).map(y=>p`<li>${y}</li>`)}
                </ul>
                <a
                  class="link-btn"
                  href=${r(f.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${a.read_chapter} ↗</a
                >
              </div>
            `):p`<p class="hint">${a.no_matches}</p>`}return p`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${o?"":"active"}"
          aria-pressed=${o?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>i.onSelectHandbookMode("chapters")}
        >
          ${a.hb_chapters}
        </button>
        <button
          type="button"
          class="pill ${o?"active":""}"
          aria-pressed=${o?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>i.onSelectHandbookMode("glossary")}
        >
          ${a.hb_glossary}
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
          @input=${u=>{let g=u.target;g&&i.onSearchInput(g.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${h.matched} / ${h.total}
        </span>
      </div>
      <div class="chapter-grid" data-search-results>${d}</div>
      ${o?p`
            <p class="hint" style="margin-top: 10px;">
              <a
                class="link-btn"
                href=${r(c)}
                target="_blank"
                rel="noopener noreferrer"
                >${a.open_glossary} ↗</a
              >
            </p>
          `:_}
    </div>
  `}var Ft=class extends ft{};Ft.directiveName="unsafeSVG",Ft.resultType=2;var ge=Kt(Ft);var oi=/^https?:\/\/[^\s<>"']+$/i;function bt(s){let e=$(s),t=[],r=o=>{let n=t.length;return t.push(o),`\0TOK${n}\0`},a=e.replace(/`([^`\n]+)`/g,(o,n)=>r(`<code>${n}</code>`)).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(o,n,c)=>{let l=c.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");if(!oi.test(l))return n;let h=$(l),d=n.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/__([^_\n]+)__/g,"<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");return r(`<a href="${h}" target="_blank" rel="noopener noreferrer">${d}</a>`)});a=a.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),a=a.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),a=a.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");for(let o=0;o<2;o+=1)a=a.replace(/\u0000TOK(\d+)\u0000/g,(n,c)=>{let l=Number(c);return t[l]??""});return a}function _e(s){return s.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(t=>t.trim())}function gr(s){let e=_e(s);return e.length>=2&&e.every(t=>/^:?-{3,}:?$/.test(t))}function _r(s){let e=String(s||"").replace(/\r\n?/g,`
`).trim();if(!e)return"";let t=e.split(`
`),r=[],i=0;for(;i<t.length;){let a=t[i],o=a.trim();if(!o){i+=1;continue}if(/^```/.test(o)){let l=[];for(i+=1;i<t.length&&!/^```/.test(t[i].trim());)l.push(t[i]),i+=1;i<t.length&&(i+=1),r.push(`<pre class="ai-md-code"><code>${$(l.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(o)){r.push("<hr>"),i+=1;continue}let n=/^(#{1,6})\s+(.+?)\s*#*$/.exec(o);if(n){let h=n[1].length<=2?"h3":"h4";r.push(`<${h}>${bt(n[2])}</${h}>`),i+=1;continue}if(o.includes("|")&&i+1<t.length&&gr(t[i+1])){let l=_e(a);i+=2;let h=[];for(;i<t.length&&t[i].trim()!==""&&t[i].includes("|");)h.push(_e(t[i])),i+=1;let d=`<thead><tr>${l.map(g=>`<th>${bt(g)}</th>`).join("")}</tr></thead>`,u=h.length?`<tbody>${h.map(g=>`<tr>${l.map((f,y)=>`<td>${bt(g[y]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";r.push(`<div class="ai-md-table-wrap"><table>${d}${u}</table></div>`);continue}if(/^>\s?/.test(o)){let l=[];for(;i<t.length&&/^>\s?/.test(t[i].trim());)l.push(t[i].trim().replace(/^>\s?/,"")),i+=1;r.push(`<blockquote>${l.map(h=>bt(h)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(o)){let l=[];for(;i<t.length&&/^[-*•]\s+/.test(t[i].trim());)l.push(`<li>${bt(t[i].trim().replace(/^[-*•]\s+/,""))}</li>`),i+=1;r.push(`<ul>${l.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(o)){let l=[];for(;i<t.length&&/^\d+[.)]\s+/.test(t[i].trim());)l.push(`<li>${bt(t[i].trim().replace(/^\d+[.)]\s+/,""))}</li>`),i+=1;r.push(`<ol>${l.join("")}</ol>`);continue}let c=[];for(;i<t.length&&t[i].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(t[i].trim())&&!(t[i].includes("|")&&i+1<t.length&&gr(t[i+1]));)c.push(bt(t[i].trim())),i+=1;c.length&&r.push(`<p>${c.join("<br>")}</p>`)}return r.join(`
`)}var ni=["M60 74 C56 64 53 56 51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 C67 56 64 64 60 74 Z","M58 74 C49 66 42 58 37 52 L40 50 L33 43 L36 41 L29 34 L32 32 L26 28 L21 24 L29 26 L31 23 L37 29 L39 27 L45 34 L47 32 L52 42 L54 41 C56 50 58 62 58 74 Z","M62 74 C71 66 78 58 83 52 L80 50 L87 43 L84 41 L91 34 L88 32 L94 28 L99 24 L91 26 L89 23 L83 29 L81 27 L75 34 L73 32 L68 42 L66 41 C64 50 62 62 62 74 Z","M57 75 C46 74 36 71 28 67 L30 65 L22 62 L24 59 L17 57 L11 53 L19 53 L21 51 L29 53 L31 51 L39 55 L41 53 C48 58 53 66 57 75 Z","M63 75 C74 74 84 71 92 67 L90 65 L98 62 L96 59 L103 57 L109 53 L101 53 L99 51 L91 53 L89 51 L81 55 L79 53 C72 58 67 66 63 75 Z"],li=["M60 73 Q60 44 60 15","M58 73 Q42 51 24 27","M62 73 Q78 51 96 27","M57 74 Q36 65 15 54","M63 74 Q84 65 105 54"],ci=["M60 58 L54 51 M60 58 L66 51","M60 47 L53 40 M60 47 L67 40","M60 36 L55 30 M60 36 L65 30","M60 26 L57 21 M60 26 L63 21","M47 58 L39 54 M47 58 L46 49","M39 47 L31 44 M39 47 L38 38","M31 36 L26 34 M31 36 L32 30","M73 58 L81 54 M73 58 L74 49","M81 47 L89 44 M81 47 L82 38","M89 36 L94 34 M89 36 L88 30","M41 66 L34 66 M41 66 L38 60","M28 60 L22 60 M28 60 L26 55","M79 66 L86 66 M79 66 L82 60","M92 60 L98 60 M92 60 L94 55"];function Z(s){let e=s.veinWidth??1.25,t=s.lateralWidth??.65,r=s.lateralOpacity??.68,i=s.petioleColor??s.stroke,a=s.defs?`<defs>${s.defs}</defs>`:"",o=ni.map(l=>`<path d="${l}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.15" stroke-linejoin="round"/>`).join(""),n=li.map(l=>`<path d="${l}" stroke="${s.veinColor}" stroke-width="${e}" stroke-linecap="round" fill="none"/>`).join(""),c=ci.map(l=>`<path d="${l}" stroke="${s.veinColor}" stroke-width="${t}" stroke-linecap="round" fill="none" opacity="${r}"/>`).join("");return`${a}${s.underlay??""}<path d="M60 73 Q60.5 83 59.5 91" stroke="${i}" stroke-width="2.5" stroke-linecap="round" fill="none"/>${o}${n}${c}${s.extra??""}`}function mr(s){let e="#2e9e5b",t="rgba(46, 158, 91, 0.22)",r="#7b8d81",i=s==="lower"||s==="whole"?e:r,a=s==="upper"||s==="whole"?e:r,o=s==="flowers"||s==="whole"?"#d99b26":r,n=s==="whole"?e:r,c="";return s==="lower"?c=`<ellipse cx="24" cy="40" rx="20" ry="7.5" fill="${t}"/>`:s==="upper"?c=`<ellipse cx="24" cy="24" rx="18" ry="7" fill="${t}"/>`:s==="flowers"?c='<ellipse cx="24" cy="11.5" rx="9" ry="9" fill="rgba(217, 155, 38, 0.24)"/>':s==="whole"&&(c=`<ellipse cx="24" cy="28" rx="20" ry="22" fill="${t}"/>`),`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      ${c}
      <path d="M13 51 L15.5 61 H32.5 L35 51 Z" fill="none" stroke="${r}" stroke-width="1.5" stroke-linejoin="round"/>
      <line x1="11.5" y1="51" x2="36.5" y2="51" stroke="${r}" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M24 51 L24 14" stroke="${n}" stroke-width="2" stroke-linecap="round"/>
      <path d="M24 39 L15 34 M24 39 L33 34 M24 25 L16 21 M24 25 L32 21" stroke="${n}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M24 4 C27 7 29.5 11 28 16 C26.5 18 21.5 18 20 16 C18.5 11 21 7 24 4 Z" fill="${o}" opacity="0.95"/>
      <path d="M21 13 C18 11 17 13 19 16 M27 13 C30 11 31 13 29 16" stroke="${o}" stroke-width="1.3" stroke-linecap="round" fill="none"/>
      <path d="M23 24 C15 19 10 20 7 24 L11 25 L9 27 C14 27 19 26 23 24 Z" fill="${a}"/>
      <path d="M25 24 C33 19 38 20 41 24 L37 25 L39 27 C34 27 29 26 25 24 Z" fill="${a}"/>
      <path d="M23 39 C13 34 8 36 4 41 L9 41.5 L7 44 C13 44 19 42 23 39 Z" fill="${i}"/>
      <path d="M25 39 C35 34 40 36 44 41 L39 41.5 L41 44 C35 44 29 42 25 39 Z" fill="${i}"/>
      ${s==="pests"?`<circle cx="32" cy="34" r="9.5" fill="rgba(217, 83, 79, 0.14)" stroke="#d9534f" stroke-width="1.5"/>
         <line x1="39" y1="41" x2="45" y2="47" stroke="#d9534f" stroke-width="2.2" stroke-linecap="round"/>
         <circle cx="30" cy="32" r="1.4" fill="#d9534f"/>
         <circle cx="35" cy="36" r="1.2" fill="#d9534f"/>
         <circle cx="29" cy="37" r="1" fill="#d9534f"/>`:""}
    </svg>
  `}function fr(s){let e=`fg-${s}`,t="";switch(s){case"n_def":t=Z({defs:`<radialGradient id="${e}-bg" cx="50%" cy="76%" r="72%">
          <stop offset="0%" stop-color="#a8ba45"/>
          <stop offset="55%" stop-color="#d8cd4e"/>
          <stop offset="100%" stop-color="#efe06a"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#8c8427",veinColor:"#a89f36",veinWidth:1.15});break;case"mg_def":t=Z({defs:`<radialGradient id="${e}-bg" cx="50%" cy="68%" r="68%">
          <stop offset="0%" stop-color="#87b848"/>
          <stop offset="48%" stop-color="#dfc443"/>
          <stop offset="100%" stop-color="#e5b835"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#296935",veinColor:"#1d6b2f",veinWidth:2.05,lateralWidth:1.1,lateralOpacity:.92});break;case"k_def":t=Z({defs:`<radialGradient id="${e}-bg" cx="50%" cy="64%" r="62%">
          <stop offset="0%" stop-color="#3c8e4b"/>
          <stop offset="68%" stop-color="#589f52"/>
          <stop offset="86%" stop-color="#d49635"/>
          <stop offset="100%" stop-color="#b84a1c"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#8f3714",veinColor:"#286432",petioleColor:"#316939",extra:'<path d="M51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 M29 34 L26 28 L21 24 L29 26 L31 23 M91 34 L94 28 L99 24 L91 26 L89 23 M17 57 L11 53 L19 53 M103 57 L109 53 L101 53" stroke="#9e3d14" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'});break;case"p_def":t=Z({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#225247"/>
          <stop offset="55%" stop-color="#2b6152"/>
          <stop offset="100%" stop-color="#1e4942"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#183832",veinColor:"#48375c",petioleColor:"#6d3b6e",extra:'<g opacity="0.82"><ellipse cx="59" cy="39" rx="5.5" ry="7.5" fill="#6f3e73"/><ellipse cx="42" cy="49" rx="5" ry="3.8" fill="#7c4738"/><ellipse cx="77" cy="48" rx="5.2" ry="3.8" fill="#6f3e73"/><ellipse cx="32" cy="60" rx="4" ry="2.8" fill="#5e3263"/><ellipse cx="86" cy="59" rx="4.2" ry="2.8" fill="#7c4738"/></g>'});break;case"ca_def":t=Z({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#53a458"/>
          <stop offset="100%" stop-color="#3c8646"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#265c2e",veinColor:"#2d6d37",extra:'<g><circle cx="57" cy="33" r="4.1" fill="#d9c64a" opacity="0.55"/><circle cx="57" cy="33" r="2.7" fill="#8f3816"/><circle cx="63" cy="46" r="3.6" fill="#d9c64a" opacity="0.5"/><circle cx="63" cy="46" r="2.3" fill="#7d2f12"/><circle cx="42" cy="47" r="3.8" fill="#d9c64a" opacity="0.5"/><circle cx="42" cy="47" r="2.5" fill="#993e1a"/><circle cx="77" cy="43" r="3.5" fill="#d9c64a" opacity="0.5"/><circle cx="77" cy="43" r="2.2" fill="#8f3816"/><circle cx="30" cy="59" r="3.1" fill="#d9c64a" opacity="0.5"/><circle cx="30" cy="59" r="2.0" fill="#7d2f12"/><circle cx="88" cy="58" r="3.2" fill="#d9c64a" opacity="0.5"/><circle cx="88" cy="58" r="2.1" fill="#943b18"/></g>'});break;case"fe_lock":t=Z({defs:`<radialGradient id="${e}-bg" cx="50%" cy="62%" r="62%">
          <stop offset="0%" stop-color="#f7ea59"/>
          <stop offset="70%" stop-color="#f2dd46"/>
          <stop offset="100%" stop-color="#e3ca36"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#1d6b2d",veinColor:"#146627",veinWidth:2.15,lateralWidth:1.2,lateralOpacity:.95});break;case"s_def":t=Z({defs:`<radialGradient id="${e}-bg" cx="50%" cy="74%" r="68%">
          <stop offset="0%" stop-color="#f0ec65"/>
          <stop offset="52%" stop-color="#d2e45c"/>
          <stop offset="100%" stop-color="#8ec458"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#6f8f2d",veinColor:"#a2b842",veinWidth:1.1});break;case"ph_fluct":t=Z({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5da357"/>
          <stop offset="100%" stop-color="#428246"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#2d5c30",veinColor:"#2c6132",extra:'<path d="M55 26 Q64 29 63 42 Q54 39 55 26 Z" fill="#e0b234" opacity="0.9"/><path d="M38 42 Q49 41 47 51 Q37 51 38 42 Z" fill="#9c451d" opacity="0.85"/><path d="M72 41 Q84 39 83 50 Q72 52 72 41 Z" fill="#e0b234" opacity="0.88"/><circle cx="62" cy="54" r="3.4" fill="#823716" opacity="0.88"/><path d="M22 57 Q31 54 32 62 Q24 64 22 57 Z" fill="#c77a28" opacity="0.85"/>'});break;case"ec_burn":t=Z({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3c8f49"/>
          <stop offset="100%" stop-color="#2c7539"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#1f5428",veinColor:"#266330",extra:'<g><path d="M57.5 20 L60 11 L62.5 20 Z" fill="#d9b23a"/><path d="M58.4 17.5 L60 11 L61.6 17.5 Z" fill="#7c2f10"/><path d="M27 29 L21 24 L29 25 Z" fill="#d9b23a"/><path d="M25.5 27.5 L21 24 L27.5 25 Z" fill="#7c2f10"/><path d="M93 29 L99 24 L91 25 Z" fill="#d9b23a"/><path d="M94.5 27.5 L99 24 L92.5 25 Z" fill="#7c2f10"/><path d="M18 56 L11 53 L19 52.5 Z" fill="#7c2f10"/><path d="M102 56 L109 53 L101 52.5 Z" fill="#7c2f10"/></g>'});break;case"pm":t=Z({defs:`<radialGradient id="${e}-pm" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
          <stop offset="62%" stop-color="#ecf2ed" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#dce6de" stop-opacity="0"/>
        </radialGradient>`,fill:"#428b4d",stroke:"#23542b",veinColor:"#2a6333",extra:`<g><ellipse cx="59" cy="36" rx="9" ry="6.8" fill="url(#${e}-pm)"/><ellipse cx="44" cy="49" rx="8" ry="5.6" fill="url(#${e}-pm)"/><ellipse cx="77" cy="46" rx="8.5" ry="5.8" fill="url(#${e}-pm)"/><ellipse cx="30" cy="59" rx="6" ry="4" fill="url(#${e}-pm)"/><circle cx="59" cy="36" r="2.2" fill="#f7faf7"/><circle cx="77" cy="46" r="1.8" fill="#f7faf7"/></g>`});break;case"mites":t=Z({fill:"#468d4f",stroke:"#24572c",veinColor:"#2c6634",extra:`<g fill="#f5e678"><circle cx="57" cy="27" r="1.1"/><circle cx="62" cy="31" r="1.2"/><circle cx="58" cy="36" r="1.0"/><circle cx="63" cy="41" r="1.1"/><circle cx="44" cy="43" r="1.1"/><circle cx="48" cy="48" r="1.2"/><circle cx="41" cy="49" r="1.0"/><circle cx="74" cy="43" r="1.1"/><circle cx="79" cy="48" r="1.2"/><circle cx="73" cy="51" r="1.0"/><circle cx="32" cy="58" r="1.1"/><circle cx="87" cy="58" r="1.1"/></g>
        <g stroke="#e6f0e9" stroke-width="0.75" opacity="0.86" fill="none"><path d="M46 62 Q60 56 74 62"/><path d="M48 66 Q60 61 72 66"/><path d="M51 56 L69 68 M69 56 L51 68"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12.5" rx="3.2" ry="4" fill="#c97228"/><circle cx="10.8" cy="11.5" r="0.9" fill="#4f290d"/><circle cx="13.2" cy="11.5" r="0.9" fill="#4f290d"/><path d="M9 10 L6 8 M9 12 L5.5 12 M9 14 L6 16 M15 10 L18 8 M15 12 L18.5 12 M15 14 L18 16" stroke="#7d4416" stroke-width="0.9" stroke-linecap="round"/></g>`});break;case"thrips":t=Z({fill:"#438c4d",stroke:"#22542a",veinColor:"#2a6432",extra:`<path d="M56 26 Q63 32 58 41 Q64 47 59 55 M37 44 Q46 47 48 56 M76 41 Q82 47 74 56" stroke="#dce6ed" stroke-width="3.4" stroke-linecap="round" fill="none" opacity="0.88"/>
        <g fill="#1c2226"><circle cx="59" cy="31" r="1.0"/><circle cx="61" cy="44" r="1.1"/><circle cx="58" cy="52" r="0.9"/><circle cx="44" cy="49" r="1.0"/><circle cx="77" cy="48" r="1.0"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="1.6" ry="5.5" transform="rotate(28 12 12)" fill="#c9a536" stroke="#755c14" stroke-width="0.7"/></g>`});break;case"aphids":t=Z({fill:"#489151",stroke:"#25592c",veinColor:"#2c6834",extra:`<g fill="#b5e346" stroke="#3c691c" stroke-width="0.75">
          <ellipse cx="59" cy="61" rx="2.4" ry="3.3"/><ellipse cx="64" cy="66" rx="2.3" ry="3.1"/><ellipse cx="55" cy="68" rx="2.2" ry="3.0"/><ellipse cx="61" cy="54" rx="2.1" ry="2.8"/><ellipse cx="57" cy="76" rx="1.9" ry="2.6"/>
        </g>
        <path d="M58 58 L56 56 M60 58 L62 56 M63 63 L61 61 M65 63 L67 61" stroke="#3c691c" stroke-width="0.7" stroke-linecap="round"/>
        <ellipse cx="75" cy="52" rx="3.2" ry="2.4" fill="#d9f0ff" stroke="#7fb9e0" stroke-width="0.7" opacity="0.9"/>`});break;case"whiteflies":t=Z({fill:"#468f4f",stroke:"#25592c",veinColor:"#2b6734",extra:`<g fill="#ffffff" stroke="#8597a6" stroke-width="0.8" stroke-linejoin="round">
          <path d="M84 22 L93 16 L90 25 Z M84 22 L93 28 L90 19 Z"/>
          <path d="M25 22 L16 16 L19 25 Z M25 22 L16 28 L19 19 Z"/>
          <path d="M95 40 L103 35 L101 43 Z M95 40 L103 45 L101 37 Z"/>
          <path d="M18 42 L10 38 L12 45 Z M18 42 L10 47 L12 40 Z"/>
        </g>
        <g fill="#f0e48c"><circle cx="84" cy="22" r="1.2"/><circle cx="25" cy="22" r="1.2"/><circle cx="95" cy="40" r="1.1"/></g>`});break;case"broad_mites":t=`<defs><linearGradient id="${e}-sh" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#358546"/><stop offset="65%" stop-color="#75692c"/><stop offset="100%" stop-color="#5c4620"/>
      </linearGradient></defs>
      <path d="M52 86 L52 46" stroke="#245c2c" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M52 72 C42 54 44 31 57 18 C64 31 69 47 59 72 Z" fill="url(#${e}-sh)" stroke="#1d5227" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M51 68 C33 64 22 49 30 39 C38 45 45 54 51 68 Z" fill="#469452" stroke="#1d5227" stroke-width="1.35"/>
      <path d="M52 54 Q40 42 35 30 Q47 36 52 49" fill="#827031" stroke="#3f3616" stroke-width="1.2"/>
      <circle cx="82" cy="34" r="15" fill="#edf5ef" stroke="#266131" stroke-width="2.2"/>
      <circle cx="82" cy="34" r="12" fill="none" stroke="#a6c7ad" stroke-width="0.9" stroke-dasharray="2 2"/>
      <line x1="93" y1="45" x2="105" y2="57" stroke="#266131" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="82" cy="30" rx="4" ry="2.8" fill="#d9ba52" stroke="#856e1d" stroke-width="0.8"/>
      <text x="82" y="42.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="700" fill="#1d5227">60\xD7</text>`;break;case"light_stress":t=`<defs>
        <linearGradient id="${e}-bleach" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#60a85b"/><stop offset="55%" stop-color="#e3de6b"/><stop offset="100%" stop-color="#f7f4b2"/>
        </linearGradient>
      </defs>
      <rect x="34" y="7" width="52" height="5.5" rx="2.5" fill="#52606d" stroke="#2f3b45" stroke-width="1"/>
      <g stroke="#f0b429" stroke-width="1.8" stroke-linecap="round" opacity="0.9">
        <line x1="42" y1="15" x2="36" y2="29"/><line x1="54" y1="15" x2="52" y2="30"/><line x1="66" y1="15" x2="68" y2="30"/><line x1="78" y1="15" x2="84" y2="29"/>
      </g>
      <path d="M60 88 L60 52" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 60 C42 66 25 53 18 33 L24 38 L22 42 C33 52 46 54 60 51 Z" fill="#4f9c58" stroke="#24592b" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M60 60 C78 66 95 53 102 33 L96 38 L98 42 C87 52 74 54 60 51 Z" fill="url(#${e}-bleach)" stroke="#8c8224" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M36 53 L48 53 M72 53 L84 53" stroke="#2d6b35" stroke-width="0.9" opacity="0.6"/>`;break;case"n_tox":t=`<defs><linearGradient id="${e}-claw" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#19632c"/><stop offset="100%" stop-color="#0e3d1a"/>
      </linearGradient></defs>
      <path d="M60 88 L60 36" stroke="#12421e" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 44 C42 36 22 41 18 70 C24 58 31 53 38 54 C46 54 53 54 60 53 Z" fill="url(#${e}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M60 44 C78 36 98 41 102 70 C96 58 89 53 82 54 C74 54 67 54 60 53 Z" fill="url(#${e}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M36 44 Q46 42 54 46 M66 46 Q74 42 84 44" stroke="#75c787" stroke-width="1.2" stroke-linecap="round" fill="none" opacity="0.55"/>
      <path d="M60 36 C55 24 57 18 60 14 C63 18 65 24 60 36 Z" fill="#175927" stroke="#092910" stroke-width="1.2"/>`;break;case"wind_burn":t=`<path d="M66 88 L66 34" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M66 44 C82 37 97 39 105 46 C93 51 80 51 66 51 Z" fill="#4b9955" stroke="#24592b" stroke-width="1.4"/>
      <path d="M66 44 C50 38 39 51 45 69 C50 56 56 54 66 54 Z" fill="#34753d" stroke="#1b4a22" stroke-width="1.5"/>
      <path d="M66 58 C84 54 96 60 101 70 C90 67 78 65 66 64 Z" fill="#3e8747" stroke="#1f5226" stroke-width="1.35"/>
      <g stroke="#2980b9" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M10 34 H34 L28 29"/><path d="M8 48 H32 L26 43"/><path d="M12 62 H34 L28 57"/>
      </g>`;break;case"overwater":t=`<defs><linearGradient id="${e}-pot" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#3c6685"/><stop offset="100%" stop-color="#284861"/>
      </linearGradient></defs>
      <path d="M32 64 L36 89 H84 L88 64 Z" fill="url(#${e}-pot)" stroke="#1d384d" stroke-width="1.5" stroke-linejoin="round"/>
      <rect x="30" y="61" width="60" height="5" rx="2" fill="#4a799c" stroke="#1d384d" stroke-width="1.3"/>
      <path d="M40 75 Q48 71 56 75 T72 75 T82 75" stroke="#8fd3ff" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      <path d="M43 82 Q52 79 60 82 T77 82" stroke="#8fd3ff" stroke-width="1.4" fill="none" opacity="0.7" stroke-linecap="round"/>
      <path d="M60 61 L60 28" stroke="#286330" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 35 C42 24 23 38 25 60 C33 46 46 42 60 44 Z" fill="#3b8245" stroke="#205227" stroke-width="1.5"/>
      <path d="M60 35 C78 24 97 38 95 60 C87 46 74 42 60 44 Z" fill="#3b8245" stroke="#205227" stroke-width="1.5"/>
      <path d="M60 28 C55 20 57 14 60 11 C63 14 65 20 60 28 Z" fill="#489452" stroke="#205227" stroke-width="1.2"/>`;break;case"underwater":t=`<path d="M32 64 L36 89 H84 L88 64 Z" fill="#bfa077" stroke="#7d5f3c" stroke-width="1.5" stroke-linejoin="round"/>
      <rect x="30" y="61" width="60" height="5" rx="2" fill="#cfaE84" stroke="#7d5f3c" stroke-width="1.3"/>
      <path d="M43 70 L49 78 L55 72 L60 80 M68 70 L74 79 L78 73" stroke="#6e4f2c" stroke-width="1.3" fill="none" stroke-linecap="round"/>
      <path d="M60 61 Q60 44 63 32" stroke="#5b8248" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path d="M61 38 C48 44 37 54 32 65 C41 56 50 50 61 46 Z" fill="#82ab67" stroke="#4f703a" stroke-width="1.35"/>
      <path d="M61 38 C74 44 84 54 88 65 C79 56 70 50 61 46 Z" fill="#82ab67" stroke="#4f703a" stroke-width="1.35"/>
      <path d="M61 49 C51 54 44 61 40 69 C48 62 54 57 61 54 Z" fill="#92b876" stroke="#587a42" stroke-width="1.1"/>`;break;case"pythium":t=`<rect x="28" y="52" width="64" height="37" rx="5" fill="#4a382b" stroke="#2e2118" stroke-width="1.5"/>
      <path d="M60 52 L60 20" stroke="#5d854c" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M60 27 C44 33 34 42 32 49 C43 43 52 37 60 34 Z" fill="#96b562" stroke="#557034" stroke-width="1.3"/>
      <path d="M60 27 C76 33 86 42 88 49 C77 43 68 37 60 34 Z" fill="#96b562" stroke="#557034" stroke-width="1.3"/>
      <g stroke="#8c4e24" stroke-width="2.7" stroke-linecap="round" fill="none">
        <path d="M60 54 C53 63 45 73 41 85"/><path d="M60 54 C58 67 62 76 57 86"/><path d="M60 54 C67 64 75 73 79 85"/>
      </g>
      <g stroke="#613314" stroke-width="1.5" stroke-linecap="round" fill="none">
        <path d="M51 67 L46 72 M69 68 L74 74 M59 73 L64 78"/>
      </g>`;break;case"damping_off":t=`<rect x="24" y="64" width="72" height="25" rx="4" fill="#3a596d" stroke="#233b4a" stroke-width="1.5"/>
      <path d="M32 72 Q46 69 60 72 T88 72" stroke="#7fb9e0" stroke-width="1.3" fill="none" opacity="0.6"/>
      <path d="M58 64 L58 55" stroke="#6b3416" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="58" cy="56" r="2.2" fill="#823b16"/>
      <path d="M58 55 Q73 42 89 47" stroke="#549e57" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <ellipse cx="91" cy="43" rx="8.5" ry="4.2" transform="rotate(-14 91 43)" fill="#6ec071" stroke="#2c6b34" stroke-width="1.1"/>
      <ellipse cx="92" cy="51.5" rx="7.8" ry="3.8" transform="rotate(14 92 51.5)" fill="#6ec071" stroke="#2c6b34" stroke-width="1.1"/>`;break;case"botrytis":t=`<defs><radialGradient id="${e}-rot" cx="50%" cy="50%" r="55%">
        <stop offset="0%" stop-color="#5e5248"/><stop offset="65%" stop-color="#87796c"/><stop offset="100%" stop-color="#a89b8d"/>
      </radialGradient></defs>
      <path d="M60 78 L60 91" stroke="#285c2d" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 12 C72 19 79 34 78 52 C77 65 73 74 68 78 H52 C47 74 43 65 42 52 C41 34 48 19 60 12 Z" fill="#468a4b" stroke="#235227" stroke-width="1.5"/>
      <path d="M46 28 C41 25 38 29 43 34 M74 28 C79 25 82 29 77 34 M43 56 C37 54 35 59 42 63 M77 58 C83 56 84 61 76 64" fill="#5aa35c" stroke="#235227" stroke-width="1.1"/>
      <ellipse cx="60" cy="48" rx="12.5" ry="16" fill="url(#${e}-rot)" stroke="#5c5046" stroke-width="1.1" stroke-dasharray="2.5 1.5"/>
      <path d="M72 44 L100 32 L96 41 L74 49 Z" fill="#ebd250" stroke="#99821f" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M97 34 L104 30" stroke="#c7522a" stroke-width="1.3" stroke-dasharray="2 1.5"/>`;break;case"hermie":t=`<path d="M60 76 L60 91" stroke="#285c2d" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 14 C72 22 78 44 73 75 H47 C42 44 48 22 60 14 Z" fill="#448a4a" stroke="#225227" stroke-width="1.5"/>
      <path d="M54 35 Q60 22 65 34" stroke="#f7dc3e" stroke-width="4.2" stroke-linecap="round" fill="none"/>
      <path d="M63 48 Q73 37 72 50" stroke="#f7dc3e" stroke-width="3.8" stroke-linecap="round" fill="none"/>
      <path d="M49 52 Q54 43 57 53" stroke="#f2cf30" stroke-width="3.2" stroke-linecap="round" fill="none"/>
      <ellipse cx="47" cy="72" rx="4.5" ry="5.5" fill="#d9c648" stroke="#7d6f18" stroke-width="1.2"/>
      <ellipse cx="73" cy="72" rx="4.5" ry="5.5" fill="#d9c648" stroke="#7d6f18" stroke-width="1.2"/>`;break;case"foxtailing":t=`<rect x="38" y="6" width="44" height="4.5" rx="2" fill="#f0b429"/>
      <path d="M60 78 L60 91" stroke="#285c2d" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 32 C74 39 78 58 72 78 H48 C42 58 46 39 60 32 Z" fill="#448c4a" stroke="#225227" stroke-width="1.5"/>
      <path d="M57 38 L53 16 L61 28 L66 13 L71 36 Z" fill="#77c26e" stroke="#29632f" stroke-width="1.35" stroke-linejoin="round"/>
      <path d="M47 48 L36 30 L51 40 Z M73 46 L85 30 L71 39 Z" fill="#77c26e" stroke="#29632f" stroke-width="1.25" stroke-linejoin="round"/>
      <g stroke="#f0b429" stroke-width="1.4" stroke-linecap="round" opacity="0.85">
        <line x1="46" y1="13" x2="43" y2="21"/><line x1="60" y1="13" x2="60" y2="20"/><line x1="74" y1="13" x2="77" y2="21"/>
      </g>`;break;case"hlvd":t=`<path d="M44 88 L44 38 M44 50 L74 66 M44 62 L24 72" stroke="#6a7d52" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      <circle cx="44" cy="34" r="6.5" fill="#7ca368" stroke="#456138" stroke-width="1.2"/>
      <circle cx="75" cy="66" r="5" fill="#8bb076" stroke="#456138" stroke-width="1.1"/>
      <circle cx="24" cy="72" r="4.5" fill="#8bb076" stroke="#456138" stroke-width="1.1"/>
      <rect x="64" y="16" width="42" height="24" rx="6" fill="#edf5ef" stroke="#266131" stroke-width="1.5"/>
      <text x="85" y="32" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" font-weight="700" fill="#1d5227">PCR</text>`;break;case"gnats":t=`<rect x="18" y="60" width="84" height="29" rx="4" fill="#4b3a2c" stroke="#2d2219" stroke-width="1.5"/>
      <path d="M32 74 Q36 72 40 74 M54 78 Q58 76 62 78" stroke="#d9e3cf" stroke-width="2.1" stroke-linecap="round" fill="none"/>
      <rect x="78" y="18" width="20" height="30" rx="2.5" fill="#f7da3e" stroke="#a68a14" stroke-width="1.4"/>
      <line x1="88" y1="48" x2="88" y2="60" stroke="#7d6b1e" stroke-width="1.5"/>
      <g fill="#1c2024">
        <ellipse cx="38" cy="38" rx="2.8" ry="1.8"/><ellipse cx="56" cy="29" rx="2.8" ry="1.8"/><ellipse cx="47" cy="49" rx="2.5" ry="1.6"/><circle cx="85" cy="29" r="1.9"/><circle cx="91" cy="37" r="1.7"/>
      </g>
      <g stroke="#788591" stroke-width="0.9" fill="none">
        <path d="M35 36 L31 32 M41 36 L45 32 M53 27 L49 23 M59 27 L63 23"/>
      </g>`;break;default:t=Z({fill:"#489451",stroke:"#25592c",veinColor:"#2c6834"})}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}var di=["live_climate","statistics","hardware"];function pi(s){return Array.isArray(s.ai_sections)&&s.ai_sections.length>0?s.ai_sections:[...di]}function hi(s,e){if(e.selectedSections===null)return[...s];let t=new Set(e.selectedSections);return s.filter(r=>t.has(r))}function ui(s,e,t,r,i){let a=i.ai_prompts;if(!a)return[];let o=[];return a.overall_label&&a.overall_text&&o.push({id:"overall",label:a.overall_label,text:a.overall_text}),a.climate_label&&a.climate_text&&o.push({id:"climate",label:a.climate_label,text:a.climate_text}),(t.includes("camera")||e.photos.length>0)&&a.leaf_photo_label&&a.leaf_photo_text&&o.push({id:"leaf_photo",label:a.leaf_photo_label,text:a.leaf_photo_text}),s.phase==="drying"||s.phase==="curing"?a.drying_label&&a.drying_text&&o.push({id:"drying",label:a.drying_label,text:a.drying_text}):a.phase_label&&a.phase_text&&o.push({id:"phase",label:a.phase_label,text:a.phase_text}),t.includes("energy")&&a.energy_label&&a.energy_text&&o.push({id:"energy",label:a.energy_label,text:a.energy_text}),a.symptom_label&&a.symptom_text&&r.cause&&o.push({id:`symptom_${r.id}`,label:a.symptom_label.replace("{cause}",r.cause),text:a.symptom_text.replace("{cause}",r.cause).replace("{symptom}",r.label)}),o}function gi(s,e,t,r,i){if(!s||!s.ai_task_entity||!s.entities?.status||!e)return _;let a=pi(s),o=hi(a,e),n=new Set(o),c=ui(s,e,a,t,r),l=o.length===a.length?(r.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(a.length)):(r.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(o.length)).replace("{total}",String(a.length)),h=e.photos.length>=3,d=_;if(e.error)d=p`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${r.ai_error} ${e.error}
      </p>
    `;else if(e.result){let u=e.result.camera_attached?r.ai_cam_yes:e.result.camera_skipped_reason==="dark_period_guard"?r.ai_cam_dark:e.result.camera_skipped_reason==="disabled"&&r.ai_cam_disabled||r.ai_cam_no,g=Number(e.result.user_photos_attached||0),f=_r(e.result.analysis||"");d=p`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${s.name}</span>
          <span class="badge ${e.result.camera_attached?"badge-ok":"badge-soft"}">
            ${u}
          </span>
          ${g>0?p`
                <span class="badge badge-ok">
                  📷
                  ${(r.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(g))}
                </span>
              `:_}
        </div>
        <div class="ai-md">${dt(f)}</div>
      </div>
    `}return p`
    <div class="panel-card ai-panel" style="margin-top: 12px;">
      <div class="ai-panel-head">
        <div class="panel-title" style="margin-bottom: 0;">
          ✨ ${r.ai_title} · ${s.name}
        </div>
        <span class="badge badge-soft">${r.ai_readonly_badge||"Read-Only"}</span>
      </div>
      ${c.length>0?p`
            <div class="ai-chips-row">
              ${c.map(u=>p`
                  <button
                    type="button"
                    class="ai-chip ${e.focus.trim()===u.text.trim()?"active":""}"
                    data-ai-chip=${u.id}
                    @click=${()=>i.onSelectAiPrompt(u.text)}
                  >
                    ${u.label}
                  </button>
                `)}
            </div>
          `:_}
      <form
        class="ai-input-row"
        id="form-ai-check"
        @submit=${u=>{u.preventDefault(),i.onRunAiCheck()}}
      >
        <input
          id="in-ai-focus"
          class="search-input"
          style="margin-bottom: 0; flex: 1;"
          type="text"
          aria-label=${r.ai_focus_placeholder}
          placeholder=${r.ai_focus_placeholder}
          .value=${e.focus}
          @input=${u=>{let g=u.target;g&&i.onAiFocusInput(g.value)}}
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
            ${a.map(u=>{let g=r.ai_sources?.[u]||u;return p`
                <label class="ai-source-option">
                  <input
                    type="checkbox"
                    data-ai-section=${u}
                    .checked=${n.has(u)}
                    @change=${()=>i.onToggleAiSection(u)}
                  />
                  <span>${g}</span>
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
          @change=${u=>{let g=u.target;g?.files&&g.files.length>0&&(i.onAddAiPhotos(g.files),g.value="")}}
        />
        <button
          type="button"
          class="ai-tool-btn"
          id="btn-ai-photo"
          title=${r.ai_photo_btn_title||""}
          ?disabled=${h||e.busy}
          @click=${u=>{u.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
        >
          📷 ${r.ai_photo_btn||"Photo"}${e.photos.length>0?` (${e.photos.length}/${3})`:""}
        </button>
      </div>
      ${e.photos.length>0?p`
            <div class="ai-photo-strip">
              ${e.photos.map(u=>p`
                  <div class="ai-photo-thumb" data-photo-id=${u.id}>
                    <img src=${u.previewUrl} alt=${u.name} />
                    <button
                      type="button"
                      class="ai-photo-remove"
                      ?disabled=${e.busy}
                      aria-label=${r.ai_photo_remove||"Remove photo"}
                      @click=${()=>i.onRemoveAiPhoto(u.id)}
                    >
                      ×
                    </button>
                  </div>
                `)}
            </div>
          `:_}
      ${d}
    </div>
  `}function br({loc:s,zoneId:e,symptomId:t,docsUrl:r,activeCtx:i,live:a,aiState:o,callbacks:n}){let c=s.ui,l=s.decimal_sep||".",h=Array.isArray(s.triage_zones)?s.triage_zones:[],d=h.find(y=>y.id===e)||h[0];if(!d)return{template:_,zoneId:e,symptomId:t};let u=Array.isArray(d.symptoms)?d.symptoms:[],g=u.find(y=>y.id===t)||u[0];return g?{template:p`
    <div class="section-block">
      <div class="step-label">${c.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${ge(mr(d.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${h.map(y=>p`
              <button
                type="button"
                class="pill ${y.id===d.id?"active":""}"
                aria-pressed=${y.id===d.id?"true":"false"}
                data-zone=${y.id}
                @click=${()=>n.onSelectZone(y.id,y.symptoms[0]?.id??"")}
              >
                ${y.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${c.diag_step2}</div>
      <div class="pill-row">
        ${u.map(y=>p`
            <button
              type="button"
              class="pill pill-sub ${y.id===g.id?"active":""}"
              aria-pressed=${y.id===g.id?"true":"false"}
              data-symptom=${y.id}
              @click=${()=>n.onSelectSymptom(y.id)}
            >
              ${y.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${c.diag_cause}</div>
            <div class="result-title">${g.cause}</div>
          </div>
          <span class="badge badge-accent">${g.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${ge(fr(g.id))}
            <div class="symptom-svg-caption">${c.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${c.diag_why}:</strong> ${g.why}
            </p>
            <div class="result-subhead">${c.diag_check}</div>
            <div data-live-slot="diag-live">
              ${ir(i,a,g.id,c,l)}
            </div>
            <ul class="clean-list">
              ${g.check.map(y=>p`<li>${y}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${c.diag_action}</div>
        <p class="result-text">${g.action}</p>
        ${g.confused?p`
              <p class="result-text">
                <strong>${c.diag_confused}:</strong> ${g.confused}
              </p>
            `:_}
        <div class="result-footer">
          <span class="hint">${c.diag_note}</span>
          <a
            class="link-btn"
            href=${r(g.chapter)}
            target="_blank"
            rel="noopener noreferrer"
            >${c.read_chapter} ↗</a
          >
        </div>
      </div>
      ${gi(i,o,g,c,n)}
    </div>
  `,zoneId:d.id,symptomId:g.id}:{template:_,zoneId:d.id,symptomId:""}}function vr(s){return s==="variable"?"badge-ok":s==="stepped"||s==="on_off"?"badge-info":s==="passive"?"badge-accent":"badge-soft"}function _i(s){return s==="P0"?"badge-danger":s==="P1"?"badge-warn":s==="P2"?"badge-info":"badge-soft"}function mi(s){return s==="core"?"imp-core":s==="high"?"imp-high":s==="situational"?"imp-situational":s==="not_needed"?"imp-not-needed":"imp-optional"}function fi(s){return s==="full"?"badge-ok":s==="precision"?"badge-info":s==="starter"?"badge-accent":"badge-soft"}function xr({loc:s,lang:e,reports:t,recipesUrl:r,docsUrl:i,reportStateByEntity:a,callbacks:o}){let n=s.ui,c=s.decimal_sep||".",l=Array.isArray(t)?t:[],h=l.length>1,d=Array.isArray(s.chapters)&&s.chapters[0]?.file||"00-planning-and-setup-basics.md",u=n.setup_tiers||{},g=[{code:"T0",tier:"none",label:u.none||"Not configured"},{code:"T1",tier:"passive",label:u.passive||"Monitor only"},{code:"T2",tier:"on_off",label:u.on_off||"On / Off"},{code:"T3",tier:"stepped",label:u.stepped||"Stepped"},{code:"T4",tier:"variable",label:u.variable||"Variable / Loop"}];return p`
    <div class="section-block">
      ${h?p`<div class="panel-title">${n.setup_title}</div>`:_}
      <div class="tier-legend" aria-label=${n.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${n.setup_legend_title||"Control tiers:"}
        </span>
        ${g.map(f=>p`
            <span class="tier-legend-item">
              <span class="badge ${vr(f.tier)}">${f.code}</span>
              ${f.label}
            </span>
          `)}
      </div>

      ${l.map((f,y)=>{let w=f.i18n?.[e]||f.i18n?.en||f,M=Array.isArray(w.capabilities)?w.capabilities:[],F=Array.isArray(w.recommendations)?w.recommendations:[],A=m(Number(f.observed_hours||0),c,1),T=m(Number(f.observed_hours||0),c,0),D=m(Number(f.warmup_hours||72),c,0),S;F.length>0?S=p`<span class="badge badge-warn">
            ${n.setup_status_recs.replace("{count}",String(F.length))}
          </span>`:f.warmup_complete?S=p`<span class="badge badge-ok">${n.setup_status_ok}</span>`:S=p`<span class="badge badge-soft">
            ${n.setup_status_warmup.replace("{observed}",A).replace("{warmup}",D)}
          </span>`;let ot=h?f.growbox:n.setup_title,R=f.status_entity_id||"",k=R&&a[R]||{scope:"current",busy:!1,statusText:"",statusKind:""};return p`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${ot}</div>
              <div class="setup-header-badges">
                ${w.setup_stage_label?p`<span class="badge ${fi(f.setup_stage)}">
                      ${w.setup_stage_label}
                    </span>`:_}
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
                  ${M.map(x=>{let H=!!(x.tier&&x.tier!=="none"),b=x.importance==="not_needed"&&!H,U=x.tier_code?`${x.tier_code} \xB7 `:"",I=_;if(x.advisor_status==="bottleneck"&&x.recommendation_code){let N=`rec-${y}-${x.recommendation_code}`;I=p`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${N}
                        @click=${()=>o.onScrollToRecommendation(N)}
                      >
                        ${n.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else x.advisor_status==="room_ok"&&x.advisor_status_label?I=p`<span class="setup-row-status setup-row-ok">
                        ${x.advisor_status_label}
                      </span>`:x.advisor_status==="not_needed"&&x.advisor_status_label&&(I=p`<span class="hint">
                        ${x.advisor_status_label}
                      </span>`);return p`
                      <tr class=${H?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${mi(x.importance)}">
                          ${x.importance_label||"\u2014"}
                        </td>
                        <td><strong>${x.label||x.subsystem||""}</strong></td>
                        <td>
                          ${b?p`<span class="badge badge-soft">
                                ${x.importance_label||"\u2014"}
                              </span>`:p`<span class="badge ${vr(x.tier)}">
                                ${`${U}${x.tier_label||x.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${x.detail||I!==_?p`${x.detail||""}${I}`:p`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${F.length>0?p`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${n.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${F.map(x=>p`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${y}-${x.code||""}`}
                          >
                            <span class="badge ${_i(x.priority)}">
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
                `:_}

            ${f.warmup_complete?F.length===0?p`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${n.setup_all_good.replace("{observed}",T)}
                      </span>
                    </div>
                  `:_:p`
                  <div class="checklist-box">
                    <span class="hint">
                      ${n.setup_warmup_note.replace("{observed}",A).replaceAll("{warmup}",D)}
                    </span>
                  </div>
                `}

            ${R?p`
                  <div class="setup-download-bar">
                    <div class="panel-title" style="margin-bottom: 8px;">
                      ⬇ ${n.setup_report_title||"Download grow report"}
                    </div>
                    <div class="setup-download-controls">
                      <select
                        class="setup-download-select"
                        data-setup-report-scope=${R}
                        aria-label=${n.setup_report_scope_label||"Run scope"}
                        ?disabled=${k.busy}
                        .value=${k.scope}
                        @change=${x=>{let b=x.target?.value;(b==="current"||b==="latest"||b==="all")&&o.onChangeReportScope(R,b)}}
                      >
                        <option
                          value="current"
                          ?selected=${k.scope==="current"}
                        >
                          ${n.setup_report_scope_current||"Current run (interim)"}
                        </option>
                        <option
                          value="latest"
                          ?selected=${k.scope==="latest"}
                        >
                          ${n.setup_report_scope_latest||"Latest finished"}
                        </option>
                        <option value="all" ?selected=${k.scope==="all"}>
                          ${n.setup_report_scope_all||"All runs"}
                        </option>
                      </select>
                      ${["markdown","json","csv"].map(x=>{let H=x==="markdown"?"Markdown":x==="json"?"JSON":"CSV";return p`
                          <button
                            type="button"
                            class="mini-btn"
                            data-setup-report-format=${x}
                            data-setup-report-entity=${R}
                            data-setup-report-name=${f.growbox}
                            ?disabled=${k.busy}
                            @click=${()=>o.onDownloadReport(R,f.growbox,x)}
                          >
                            ⬇ ${H}
                          </button>
                        `})}
                    </div>
                    ${k.statusText?p`<div
                          class="setup-download-status ${k.statusKind}"
                          role="status"
                        >
                          ${k.statusText}
                        </div>`:_}
                  </div>
                `:_}
          </div>
        `})}

      <div class="result-footer">
        ${/^https?:\/\//i.test(r)?p`<a
              class="link-btn"
              href=${r}
              target="_blank"
              rel="noopener noreferrer"
              >${n.setup_recipes_link} ↗</a
            >`:_}
        <a
          class="link-btn"
          href=${i(d)}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function yr({loc:s,lang:e,config:t,genetics:r,phaseMetric:i,phases:a,substrates:o,activeCtx:n,live:c,liveEntries:l,allLiveZones:h,callbacks:d}){let u=s.ui,g=s.decimal_sep||".",f=n?.phase||t.active_phase||null,y=t.active_substrate||null,w=Array.isArray(t.active_entries)?t.active_entries:null,M=!!(w&&w.length>=2),F=w?w.filter(b=>Array.isArray(b.deviations)&&b.deviations.length>0):[],A=r==="autoflower",T=Number(t.autoflower_hours_on)||18,D=Math.max(0,Math.round((24-T)*10)/10),S=`${m(T,g)}/${m(D,g)}`,ot=u.targets_genetics_auto.replace("{sched}",S),R=a.some(b=>!!b.akf_rh_cap_active),k=[{key:"vpd",label:u.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:u.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:u.chart_metric_rh||"RH %"},{key:"dli",label:u.chart_metric_dli||"DLI"}],x=nr({phases:a,metric:i,lang:e,sep:g,activePhase:f,activeEntries:w,live:c,liveEntries:l,t:u}),H=pr({substrates:o,lang:e,sep:g,activeSub:y,activeEntries:w,liveZones:h.length?h:c?.zones||[],t:u});return p`
    <div class="section-block">
      <div data-live-slot="targets-bar">
        ${rr(n,c,u,g)}
      </div>

      ${F.length>0?p`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${u.deviations_title}
              </div>
              ${F.map(b=>p`
                  <div class="deviation-group">
                    <div class="deviation-tent">${b.name}</div>
                    <ul class="clean-list">
                      ${(b.deviations||[]).map(U=>{let I=U.i18n?.[e]||U.i18n?.en||{};return p`
                          <li>
                            <strong>${I.label||""}:</strong>
                            <code>${I.configured||""}</code>
                            <span class="hint">
                              (${u.deviations_rec} ${I.recommended||""} ·
                              ${I.source||""})
                            </span>
                          </li>
                        `})}
                    </ul>
                  </div>
                `)}
            </div>
          `:_}

      <div class="targets-bar">
        <div class="panel-title" style="margin-bottom: 0;">
          ${u.chart_phase_title||u.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${k.map(b=>p`
              <button
                type="button"
                class="mini-btn ${i===b.key?"active":""}"
                aria-pressed=${i===b.key?"true":"false"}
                data-chart-metric=${b.key}
                @click=${()=>d.onSelectPhaseMetric(b.key)}
              >
                ${b.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${dt(x)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${u.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${A?"":"active"}"
            aria-pressed=${A?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>d.onSelectGenetics("photoperiod")}
          >
            ${u.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${A?"active":""}"
            aria-pressed=${A?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>d.onSelectGenetics("autoflower")}
          >
            ${ot}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${u.col_phase}</th>
              <th>${u.col_light}</th>
              <th>${u.col_temp}</th>
              <th>${u.col_rh}</th>
              <th>${u.col_vpd}</th>
              <th>${u.col_dli}</th>
              <th>${u.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${a.map(b=>{let U=w?w.filter(z=>z.phase===b.phase).map(z=>z.name):[],I=w?U.length>0:b.phase===f,N=M&&U.length>0?`${u.active_badge} \xB7 ${U.join(", ")}`:u.active_badge,J=b.names?.[e]||b.names?.en||b.phase,et=b.photoperiod_h===0?"0/24":A?S:`${m(b.photoperiod_h,g)}/${m(24-b.photoperiod_h,g)}`,W=`${m(b.day_temp_c[0],g)}\u2013${m(b.day_temp_c[1],g)}\xB0 / ${m(b.night_temp_c[0],g)}\u2013${m(b.night_temp_c[1],g)}\xB0`,v=`${m(b.target_rh_pct[0],g)}\u2013${m(b.target_rh_pct[1],g)}%${b.akf_rh_cap_active?"*":""}`,L=b.leaf_vpd_kpa?`${m(b.leaf_vpd_kpa[0],g,2)}\u2013${m(b.leaf_vpd_kpa[1],g,2)}`:"\u2014",E=b.dli_mol_m2_d?`${m(b.dli_mol_m2_d[0],g)}\u2013${m(b.dli_mol_m2_d[1],g)}`:"\u2014",P=A?b.ppfd_auto||b.ppfd_18h:b.ppfd_12h||b.ppfd_18h,q=P?`${P[0]}\u2013${P[1]}`:"\u2014";return p`
                <tr class=${I?"row-active":""}>
                  <td>
                    <strong>${J}</strong>
                    ${I?p` <span class="badge badge-ok">${N}</span>`:_}
                  </td>
                  <td><code>${et}</code></td>
                  <td>${W}</td>
                  <td>${v}</td>
                  <td>${L}</td>
                  <td>${E}</td>
                  <td>${q}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${R?p`<div class="hint" style="margin-top: 6px;">${u.targets_akf_note}</div>`:_}

      <div class="panel-title" style="margin-top: 16px;">${u.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${dt(H)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${u.col_sub}</th>
              <th>${u.col_vwc}</th>
              <th>${u.col_pulse}</th>
              <th>${u.col_ph}</th>
              <th>${u.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${o.map(b=>{let U=w?w.filter(E=>Array.isArray(E.substrates)&&E.substrates.includes(b.substrate)).map(E=>E.name):[],I=w?U.length>0:b.substrate===y,N=M&&U.length>0?`${u.active_badge} \xB7 ${U.join(", ")}`:u.active_badge,J=b.names?.[e]||b.names?.en||b.substrate,et=b.i18n?.[e]||b.i18n?.en||{},W=et.ec_veg||"",v=et.ec_flower||"",L=W===v?W:`${W} / ${v}`;return p`
                <tr class=${I?"row-active":""}>
                  <td>
                    <strong>${J}</strong>
                    ${I?p` <span class="badge badge-ok">${N}</span>`:_}
                  </td>
                  <td>
                    ${m(b.veg_vwc_pct[0],g)}–${m(b.veg_vwc_pct[1],g)}% /
                    ${m(b.flower_vwc_pct[0],g)}–${m(b.flower_vwc_pct[1],g)}%
                  </td>
                  <td>${b.pulse_seconds}s / ${b.soak_minutes}m</td>
                  <td><code>${et.ph_range||""}</code></td>
                  <td><code>${L}</code></td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${u.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${u.drying_checklist_note}</div>
        <ul class="clean-list">
          ${u.drying_checklist_items.map(b=>p`<li>${b}</li>`)}
        </ul>
      </div>
    </div>
  `}var $r="https://github.com/manndreas/kraut-control/blob/main/docs/guide",bi="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",vi="/kraut_control_static/field_guide_locale",xi=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",vt=new Map,me=new Map,wr="kraut_control_field_guide_state_v1",kr=["diagnostics","calculators","targets","chapters","setup"];function fe(s){return s.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var be=class extends B{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._restoredTabFromSession=!1;this._aiStateByTent={};this._reportStateByEntity={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._hydrateSeq=0;this._failedLocaleKeys=new Set;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._handbookMode="chapters",this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._reportRev=0,this._restoreSessionState()}static{this.styles=ar}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_handbookMode:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0},_reportRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_sessionStorageKey(){let t=String(this._rawConfig.growbox||"").trim();return t?`${wr}:${fe(t)}`:wr}_restoreSessionState(){try{let r=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(this._sessionStorageKey());if(!r)return;let i=JSON.parse(r);if(!i||typeof i!="object")return;if(typeof i.tab=="string"&&kr.includes(i.tab)&&(this._tab=i.tab,this._restoredTabFromSession=!0),(i.handbookMode==="chapters"||i.handbookMode==="glossary")&&(this._handbookMode=i.handbookMode),typeof i.selectedTentIdx=="number"&&Number.isInteger(i.selectedTentIdx)&&i.selectedTentIdx>=0&&(this._selectedTentIdx=i.selectedTentIdx),typeof i.zoneId=="string"&&i.zoneId&&(this._zoneId=i.zoneId),typeof i.symptomId=="string"&&i.symptomId&&(this._symptomId=i.symptomId),typeof i.search=="string"&&(this._search=i.search),i.langManual&&typeof i.lang=="string"&&i.lang&&(this._lang=i.lang,this._langManual=!0),i.geneticsManual&&(i.genetics==="photoperiod"||i.genetics==="autoflower")&&(this._genetics=i.genetics,this._geneticsManual=!0),(i.dliMode==="ppfd_to_dli"||i.dliMode==="dli_to_ppfd")&&(this._dliMode=i.dliMode),(i.phaseChartMetric==="vpd"||i.phaseChartMetric==="temp"||i.phaseChartMetric==="rh"||i.phaseChartMetric==="dli")&&(this._phaseChartMetric=i.phaseChartMetric),typeof i.calcDirty=="boolean"&&(this._calcDirty=i.calcDirty),this._calcDirty){let a=o=>{let n=i[o];return typeof n=="number"&&Number.isFinite(n)?n:null};this._ppfd=a("_ppfd")??this._ppfd,this._targetDli=a("_targetDli")??this._targetDli,this._hours=a("_hours")??this._hours,this._airTemp=a("_airTemp")??this._airTemp,this._rh=a("_rh")??this._rh,this._leafOffset=a("_leafOffset")??this._leafOffset,this._nightTemp=a("_nightTemp")??this._nightTemp,this._roomTemp=a("_roomTemp")??this._roomTemp,this._roomRh=a("_roomRh")??this._roomRh,this._ecVal=a("_ecVal")??this._ecVal,this._tapEc=a("_tapEc")??this._tapEc,this._baseEc=a("_baseEc")??this._baseEc,this._mixLiters=a("_mixLiters")??this._mixLiters}if(i.aiStateByTent&&typeof i.aiStateByTent=="object"){for(let[a,o]of Object.entries(i.aiStateByTent))if(o&&typeof o=="object"){let n=o;this._aiStateByTent[a]={focus:typeof n.focus=="string"?n.focus:"",busy:!1,result:n.result??null,error:typeof n.error=="string"?n.error:null,selectedSections:Array.isArray(n.selectedSections)?n.selectedSections.filter(c=>typeof c=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let t=typeof window<"u"?window.sessionStorage:null;if(!t?.setItem)return;let r={};for(let[a,o]of Object.entries(this._aiStateByTent))r[a]={focus:o.focus||"",result:o.result??null,error:o.error??null,selectedSections:o.selectedSections?[...o.selectedSections]:null};let i={tab:this._tab,handbookMode:this._handbookMode,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:r,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};t.setItem(this._sessionStorageKey(),JSON.stringify(i))}catch{}}_aiState(t){let r=t?.entry_id||t?.name||"default";return this._aiStateByTent[r]||(this._aiStateByTent[r]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[r]}_availableAiSections(t){return Array.isArray(t.ai_sections)&&t.ai_sections.length>0?t.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(t,r){let i=this._aiState(t),a=this._availableAiSections(t),o=new Set(i.selectedSections!==null?i.selectedSections:a);o.has(r)?o.delete(r):o.add(r);let n=a.filter(c=>o.has(c));i.selectedSections=n.length===a.length?null:n,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(t,r){let i=this._aiState(t),a=Math.max(0,3-i.photos.length);if(a===0)return;let o=Array.from(r).slice(0,a),n=this._localeData()?.ui;for(let c of o){if(i.photos.length>=3)break;try{let l=await Je(c);if(i.photos.length>=3)break;i.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:c.name||"photo.jpg",previewUrl:l.previewUrl,base64:l.base64,mimeType:l.mimeType}),i.error=null}catch(l){let h=K(l);i.error=`${n?.ai_photo_error||"Could not attach photo:"} ${h}`}}this._aiRev+=1}_removeAiPhoto(t,r){let i=this._aiState(t);i.busy||(i.photos=i.photos.filter(a=>a.id!==r),this._aiRev+=1)}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(t=>String(t).trim().toLowerCase()):["en","de"]}_normalizeLang(t){let r=this._availableLocales(),i=String(t||"en").trim().toLowerCase().replace("_","-").split("-")[0];return r.includes(i)?i:r[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||vi).replace(/\/+$/,"")}_localeCacheKey(t){return`${this._localeBaseUrl()}|${t}`}_localeData(){return vt.get(this._localeCacheKey(this._lang))||(this._loadedLang?vt.get(this._localeCacheKey(this._loadedLang)):null)||vt.get(this._localeCacheKey("en"))||null}_ensureLocale(t,r=!1){let i=this._localeCacheKey(t);if(vt.has(i)){this._loadedLang=t,this._localeError=null,this._failedLocaleKeys.delete(i);return}if(!r&&this._failedLocaleKeys.has(i))return;this._failedLocaleKeys.delete(i);let a=me.get(i);if(!a){let o=this._localeBaseUrl(),n=async c=>{let l=`${o}/${encodeURIComponent(c)}.json${xi}`,h=await fetch(l);if(!h.ok)throw new Error(`HTTP ${h.status} (${c}.json)`);return await h.json()};a=(async()=>{try{let c=await n(t);return vt.set(i,c),c}catch(c){if(t!=="en"){let l=await n("en");return vt.set(this._localeCacheKey("en"),l),l}throw c}finally{me.delete(i)}})(),me.set(i,a)}a.then(()=>{this._localeError=null,this._failedLocaleKeys.delete(i),this._lang===t&&(this._loadedLang=vt.has(i)?t:"en"),this.requestUpdate()}).catch(o=>{this._failedLocaleKeys.add(i),this._localeError=K(o),this.requestUpdate()})}_needsConfigHydration(t){let r=Array.isArray(t.tent_contexts)&&t.tent_contexts.length>0,i=Array.isArray(t.phases)&&t.phases.length>0;return!r&&!i}_applyEffectiveConfig(t){if(this._config=t,!this._langManual&&t.language&&(this._lang=this._normalizeLang(t.language)),t.initial_tab&&kr.includes(t.initial_tab)&&t.initial_tab===this._rawConfig.initial_tab&&(!this._restoredTabFromSession||t.initial_tab!=="diagnostics")&&(this._tab=t.initial_tab),typeof t.growbox=="string"&&t.growbox.trim()){let i=fe(t.growbox),o=this._tentContexts().findIndex(n=>n.entry_id===t.growbox||fe(n.name||"")===i);o>=0&&(this._selectedTentIdx=o)}let r=this._activeTent();if(!this._geneticsManual){let i=r?.genetics||t.active_genetics;i&&(this._genetics=i==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrated)return;let t=++this._hydrateSeq;this._hydrating=!0;try{let r={type:"kraut_control/field_guide_config"},i=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof i=="string"&&i.trim()&&(r.language=i.trim()),this._rawConfig.growbox&&(r.growbox=this._rawConfig.growbox);let a=await this._hass.callWS(r);if(t!==this._hydrateSeq)return;if(this._hydrated=!0,a&&typeof a=="object"){let o={...a,...this._rawConfig,phases:this._rawConfig.phases??a.phases,substrates:this._rawConfig.substrates??a.substrates,tent_contexts:this._rawConfig.tent_contexts??a.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??a.setup_advisor,active_entries:this._rawConfig.active_entries??a.active_entries,live_telemetry:this._rawConfig.live_telemetry??a.live_telemetry};this._applyEffectiveConfig(o),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{if(t!==this._hydrateSeq)return;this._hydrated=!0}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}setConfig(t){let r=String(this._rawConfig.growbox||"").trim();this._rawConfig=t||{},String(this._rawConfig.growbox||"").trim()!==r&&(this._restoredTabFromSession=!1,this._restoreSessionState()),this._hydrateSeq+=1,this._hydrating=!1,this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(t){if(!t?.states)return"";let r=[];for(let i of this._tentContexts()){let a=i.entities;if(!a)continue;let o=[a.status,a.phase,a.temp,a.rh,a.vpd,a.dp_spread,a.condensation_risk,a.dli,a.ppfd,a.drying_eq,a.room_temp,a.room_rh];for(let n of a.zones||[])o.push(n.vwc,n.ec,n.ph,n.water_temp);for(let n of a.jars||[])o.push(n.rh);for(let n of o){if(!n)continue;let c=t.states[n],l=n===a.status?String(c?.attributes?.is_lights_on??""):"";r.push(`${n}=${c?.state??""}:${l}`)}}return r.join("|")}set hass(t){if(this._hass=t,!this._hydrated&&t&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&t){let i=t.locale?.language||t.language;if(i){let a=this._normalizeLang(i);if(a!==this._lang){this._lang=a,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(t);return}}}let r=this._computeLiveSignature(t);r!==this._lastLiveSig&&(this._lastLiveSig=r,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let t=this._tentContexts();if(!t.length)return null;let r=this._selectedTentIdx>=t.length||this._selectedTentIdx<0?0:this._selectedTentIdx;return t[r]}_readLive(t){return er(t,this._hass)}_docsUrl(t){let i=this._localeData()?.docs_lang||this._lang,a=String(this._config.docs_base_url||$r).replace(/\/+$/,"");return`${/^https?:\/\//i.test(a)?a:$r}/${i}/${t}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:qe}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:Ve}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(t=>({name:t.name,phase:t.phase,live:this._readLive(t)}))}_allLiveZones(){let t=this._tentContexts(),r=t.length>=2,i=[];for(let a of t){let o=this._readLive(a);for(let n of o?.zones||[])i.push({...n,label:r&&a.name?`${a.name} \xB7 ${n.name}`:n.name})}return i}_hasReadableLiveValues(t){let r=t?this._readLive(t):null,i=this._config.live_telemetry||{};return[r?.temp??i.air_temp_c,r?.rh??i.rh_pct,r?.ppfd??i.ppfd,r?.roomTemp??i.room_temp_c,r?.roomRh??i.room_rh_pct].some(o=>typeof o=="number"&&Number.isFinite(o))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){return this._hasSetupAdvisor()?["diagnostics","calculators","targets","setup","chapters"]:["diagnostics","calculators","targets","chapters"]}_reportState(t){return this._reportStateByEntity[t]||(this._reportStateByEntity[t]={scope:"current",busy:!1,statusText:"",statusKind:""}),this._reportStateByEntity[t]}_syncLiveIntoCalculators(){let t=this._activeTent(),r=t?this._readLive(t):null,i=this._config.live_telemetry||{},a=(c,l,h,d)=>{let u=Math.round(c/d)*d;return Math.min(h,Math.max(l,Number(u.toFixed(2))))},o=!1,n=(c,l,h,d,u,g)=>{if(typeof l!="number"||!Number.isFinite(l))return;let f=a(l,h,d,u);c!==f&&(g(f),o=!0)};return n(this._airTemp,r?.temp??i.air_temp_c,14,34,.5,c=>{this._airTemp=c}),n(this._rh,r?.rh??i.rh_pct,30,85,1,c=>{this._rh=c}),n(this._leafOffset,r?.leafOffset??i.leaf_offset_c,-3,1,.5,c=>{this._leafOffset=c}),n(this._ppfd,r?.ppfd??i.ppfd,100,1400,10,c=>{this._ppfd=c}),n(this._hours,r?.hoursOn??i.hours_on,6,24,1,c=>{this._hours=c}),n(this._roomTemp,r?.roomTemp??i.room_temp_c,12,30,.5,c=>{this._roomTemp=c}),n(this._roomRh,r?.roomRh??i.room_rh_pct,25,85,1,c=>{this._roomRh=c}),o}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(t,r){switch(t){case"ppfd":this._ppfd=r;break;case"targetDli":this._targetDli=r;break;case"hours":this._hours=r;break;case"airTemp":this._airTemp=r;break;case"rh":this._rh=r;break;case"leafOffset":this._leafOffset=r;break;case"nightTemp":this._nightTemp=r;break;case"roomTemp":this._roomTemp=r;break;case"roomRh":this._roomRh=r;break;case"ecVal":this._ecVal=r;break;case"tapEc":this._tapEc=r;break;case"baseEc":this._baseEc=r;break;case"mixLiters":this._mixLiters=r;break}this._calcDirty=!0,this._persistSessionState()}async _downloadSetupReport(t,r,i){if(!t||!this._hass)return;let a=this._reportState(t);if(a.busy)return;let o=this._localeData()?.ui;a.busy=!0,a.statusText=o?.setup_report_busy||"Preparing report\u2026",a.statusKind="",this._reportRev+=1;try{let n=await jt(this._hass,{entityId:t,growboxName:r||"Growbox",runSelection:a.scope||"current",format:i});a.statusText=(o?.setup_report_done||"Downloaded {filename}").replace("{filename}",n.filename),a.statusKind="is-ok"}catch(n){let c=K(n);a.statusText=`${o?.setup_report_error||"Download failed:"} ${c}`,a.statusKind="is-error"}finally{a.busy=!1,this._reportRev+=1}}async _runAiCheck(){let t=this._activeTent();if(!t||!t.entities?.status||!this._hass)return;let r=this._aiState(t);if(r.busy)return;let i=[...r.photos],a=new Set(i.map(o=>o.id));r.busy=!0,r.error=null,this._aiRev+=1;try{let o=[];for(let l of i){let h=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:l.base64});h?.media_content_id&&o.push({media_content_id:h.media_content_id,media_content_type:h.media_content_type||l.mimeType})}let n={};if(r.focus.trim()&&(n.focus=r.focus.trim()),r.selectedSections!==null){let l=this._availableAiSections(t),h=new Set(r.selectedSections),d=l.filter(u=>h.has(u));n.include_sections=d,n.include_statistics=d.includes("statistics"),l.includes("camera")&&(n.include_camera=d.includes("camera"))}o.length>0&&(n.attachments=o);let c=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:t.entities.status},service_data:n,return_response:!0});r.result=c?.response||c||null,r.photos=r.photos.filter(l=>!a.has(l.id))}catch(o){r.error=K(o)}finally{r.busy=!1,this._persistSessionState(),this._aiRev+=1}}_onTabKeydown(t){let i=t.currentTarget?.getAttribute("data-tab");if(!i)return;let a=this._tabKeys(),o=a.indexOf(i);if(o<0)return;let n=-1;if(t.key==="ArrowRight"?n=(o+1)%a.length:t.key==="ArrowLeft"?n=(o-1+a.length)%a.length:t.key==="Home"?n=0:t.key==="End"&&(n=a.length-1),n<0)return;t.preventDefault();let c=a[n];this._tab=c,this._persistSessionState(),this.updateComplete.then(()=>{let l=this.shadowRoot?.getElementById(`tab-${c}`);l instanceof HTMLElement&&l.focus()})}_onTentSelectChange(t){let r=t.target;if(!r)return;let i=Number(r.value);if(!Number.isInteger(i)||i<0)return;this._selectedTentIdx=i,this._calcDirty=!1;let a=this._activeTent();!this._geneticsManual&&a?.genetics&&(this._genetics=a.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}willUpdate(){let t=this._tentContexts();t.length>0&&(this._selectedTentIdx>=t.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0);let r=this._localeData();if(!r){this._ensureLocale(this._lang);return}let i=r.triage_zones||[];if(i.length>0){let a=i.find(n=>n.id===this._zoneId)||i[0];a.id!==this._zoneId&&(this._zoneId=a.id);let o=a.symptoms||[];o.length>0&&!o.some(n=>n.id===this._symptomId)&&(this._symptomId=o[0].id)}this._tab==="calculators"&&!this._calcDirty&&this._syncLiveIntoCalculators()}render(){this._liveTick,this._aiRev,this._reportRev;let t=this._localeData();if(!t)return this._localeError?p`
          <ha-card>
            <div class="hint" role="alert">
              Failed to load Field Guide translations (${this._localeError}).
              <button
                type="button"
                class="pill-btn"
                style="margin-left:8px"
                @click=${()=>this._ensureLocale(this._lang,!0)}
              >
                Retry
              </button>
            </div>
          </ha-card>
        `:p`<ha-card><div class="hint">Loading Kraut Field Guide…</div></ha-card>`;let r=this._lang,i=t.ui,a=this._tabKeys(),o=a.includes(this._tab)?this._tab:"diagnostics",n=this._activeTent(),c=this._readLive(n),l=_;o==="diagnostics"?l=br({loc:t,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:u=>this._docsUrl(u),activeCtx:n,live:c,aiState:n?this._aiState(n):null,callbacks:{onSelectZone:(u,g)=>{this._zoneId=u,this._symptomId=g,this._persistSessionState()},onSelectSymptom:u=>{this._symptomId=u,this._persistSessionState()},onAiFocusInput:u=>{let g=this._activeTent();g&&(this._aiState(g).focus=u,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:u=>{let g=this._activeTent();g&&(this._aiState(g).focus=u,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let f=this.shadowRoot?.getElementById("in-ai-focus");f&&typeof f.focus=="function"&&f.focus()}))},onToggleAiSection:u=>{let g=this._activeTent();g&&this._toggleAiSection(g,u)},onAddAiPhotos:u=>{let g=this._activeTent();g&&this._addAiPhotos(g,u)},onRemoveAiPhoto:u=>{let g=this._activeTent();g&&this._removeAiPhoto(g,u)},onRunAiCheck:()=>{this._runAiCheck()}}}).template:o==="calculators"?l=hr({loc:t,inputs:this._calcInputs(),activeCtx:n,hasLive:this._hasReadableLiveValues(n),calcDirty:this._calcDirty,live:c,callbacks:{onSliderInput:(d,u)=>this._setCalcSliderValue(d,u),onSelectDliMode:d=>{this._dliMode=d,this._persistSessionState()},onSelectHoursPreset:d=>{this._hours=d,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}}):o==="targets"?l=yr({loc:t,lang:r,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:n,live:c,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:d=>{this._phaseChartMetric=d,this._persistSessionState()},onSelectGenetics:d=>{this._genetics=d,this._geneticsManual=!0,this._persistSessionState()}}}):o==="setup"?l=xr({loc:t,lang:r,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||bi,docsUrl:d=>this._docsUrl(d),reportStateByEntity:this._reportStateByEntity,callbacks:{onScrollToRecommendation:d=>{this.shadowRoot?.getElementById(d)?.scrollIntoView?.({behavior:"smooth",block:"center"})},onChangeReportScope:(d,u)=>{this._reportState(d).scope=u,this._reportRev+=1},onDownloadReport:(d,u,g)=>{this._downloadSetupReport(d,u,g)}}}):l=ur({loc:t,handbookMode:this._handbookMode,search:this._search,docsUrl:d=>this._docsUrl(d),callbacks:{onSelectHandbookMode:d=>{this._handbookMode=d,this._persistSessionState()},onSearchInput:d=>{this._search=d,this._persistSessionState()}}});let h=this._tentContexts();return p`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${i.title}</div>
            <div class="subtitle">${i.subtitle}</div>
          </div>
          <div class="header-controls">
            ${h.length>=2?p`
                  <select
                    id="sel-tent"
                    class="tent-select"
                    aria-label=${i.tent_selector_label}
                    .value=${String(this._selectedTentIdx)}
                    @change=${this._onTentSelectChange}
                  >
                    ${h.map((d,u)=>p`
                        <option
                          value=${u}
                          ?selected=${u===this._selectedTentIdx}
                        >
                          ${d.name}
                        </option>
                      `)}
                  </select>
                `:_}
            <div
              class="lang-switch"
              role="group"
              aria-label=${i.lang_selector_label||"Language"}
            >
              ${this._availableLocales().map(d=>p`
                  <button
                    type="button"
                    class="lang-btn ${r===d?"active":""}"
                    aria-pressed=${r===d?"true":"false"}
                    data-lang=${d}
                    @click=${()=>{this._lang=d,this._langManual=!0,this._ensureLocale(d),this._persistSessionState()}}
                  >
                    ${d.toUpperCase()}
                  </button>
                `)}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">
          ${a.map(d=>{let u=o===d;return p`
              <button
                type="button"
                class="tab-btn ${u?"active":""}"
                id=${`tab-${d}`}
                role="tab"
                aria-selected=${u?"true":"false"}
                aria-controls=${`panel-${d}`}
                tabindex=${u?"0":"-1"}
                data-tab=${d}
                @click=${()=>{this._tab=d,this._persistSessionState()}}
                @keydown=${this._onTabKeydown}
              >
                ${i.tabs[d]}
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
    `}};V("kraut-control-field-guide-card",be);it({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var ve=class extends B{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=X`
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
    .pt-link:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
      border-radius: 3px;
    }
    .pt-hint {
      font-size: 0.84rem;
      color: var(--secondary-text-color);
    }
    .pt-error {
      font-size: 0.84rem;
      color: var(--error-color, #d9534f);
    }
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",a=this._hass?.states,o=this._data?.phase_entity_id||i,n=this._data?.status_entity_id||"",c=o&&a?a[o]?.state??"":"",l=n&&a?String(a[n]?.attributes?.phase??""):"";return`${t}|${r}|${i}|${c}|${l}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let a=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=a,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=K(i),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return p`
        <ha-card>
          <div class="pt-error" role="alert">${this._error}</div>
        </ha-card>
      `;if(!this._data)return p`
        <ha-card>
          <div class="pt-hint">
            ${this._loading?"Loading KrautControl phase tip\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return p`
        <ha-card>
          <div class="pt-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.show_header!==!1,i=Array.isArray(t.deviations)?t.deviations:[],a=Array.isArray(t.tips)?t.tips:[],o=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return p`
      <ha-card>
        ${r?p`
              <div class="pt-header">
                <div class="pt-heading">📖 ${t.heading}</div>
                ${t.growbox?p`<span class="pt-tent-badge">${t.growbox}</span>`:_}
              </div>
            `:_}

        <div class="pt-summary">
          <strong>${t.phase_title}</strong>
          ${t.targets_summary?p` · ${t.targets_label}:
                <span class="pt-targets">${t.targets_summary}</span>`:_}
        </div>

        ${i.length>0?p`
              <div class="pt-deviations">
                <em>${t.deviates_label}:</em>
                ${i.map((n,c)=>p`
                    ${c>0?" \xB7 ":" "}
                    ${n.label} <code>${n.configured}</code>
                    (${t.rec_short} <code>${n.recommended}</code>,
                    ${n.source})
                  `)}
              </div>
            `:_}

        <ul class="pt-list">
          ${a.map(n=>p`<li>${n}</li>`)}
          ${o.map(n=>p`
              <li>
                <strong>
                  ${n.label} (${n.name}, VWC <code>${n.vwc_band}%</code>):
                </strong>
                ${n.tip}
              </li>
            `)}
        </ul>

        ${t.chapter_url&&t.chapter_label&&/^https?:\/\//i.test(t.chapter_url)?p`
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
            `:_}
      </ha-card>
    `}};V("kraut-control-phase-tip-card",ve);it({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});var j=1440,kt=12,It=576,Q=22,st=26;function Dt(s,e){if(!Number.isFinite(e)||e<=0)return[];let t=(s%j+j)%j;if(e>=j)return[{startMin:0,endMin:j}];let r=t+e;return r<=j?[{startMin:t,endMin:r}]:[{startMin:t,endMin:j},{startMin:0,endMin:r-j}]}function yi(s,e){let t=(s%j+j)%j,r=(e%j+j)%j,i=t===r?j:(r-t+j)%j;return Dt(t,i)}function $i(s){let e=s.mode??"normal",t=s.quiet_hours_enabled?yi(s.quiet_hours_start_minutes??1320,s.quiet_hours_end_minutes??420):[];if(e==="continuous_dark")return{litSegments:[],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};if(e==="continuous_light")return{litSegments:[{startMin:0,endMin:j}],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};let r=s.lights_on_minutes??360,a=Math.max(0,Math.min(24,s.hours_on??18))*60,o=Dt(r,a),n=Math.min(a/2,Math.max(0,s.sunrise_ramp_minutes??0)),c=Math.min(a/2,Math.max(0,s.sunset_ramp_minutes??0)),l=Math.min(a,Math.max(0,s.pre_dark_purge_minutes??0)),h=s.is_dimmable&&n>0?Dt(r,n):[],d=s.is_dimmable&&c>0?Dt(r+a-c,c):[],u=l>0?Dt(r+a-l,l):[];return{litSegments:o,sunriseSegments:h,sunsetSegments:d,purgeSegments:u,quietSegments:t}}function wi(s){let e=Math.max(0,Math.round(s)),t=Math.floor(e/60),r=e%60;return t<=0?`${r} min`:r===0?`${t} h`:`${t} h ${r} min`}function ki(s,e,t){let r=s.server_local_minutes??0,i=typeof t=="number"&&Number.isFinite(t)?t:s.server_now_utc?Date.parse(s.server_now_utc):Number.NaN;if(!Number.isFinite(i))return(r%j+j)%j;let a=Math.max(0,(e-i)/6e4);return((r+a)%j+j)%j}function Si(s,e){if(s.mode!=="normal")return null;if(s.next_transition_utc){let t=Date.parse(s.next_transition_utc);if(Number.isFinite(t))return Math.max(0,(t-e)/6e4)}return s.minutes_until_transition??null}function at(s){let e=Math.max(0,Math.min(j,s));return kt+e/j*It}function Li(s){let e=(Math.floor(s)%j+j)%j,t=String(Math.floor(e/60)).padStart(2,"0"),r=String(e%60).padStart(2,"0");return`${t}:${r}`}function Ci(s,e){let t=r=>Number.isInteger(r)?String(r):String(Number(r.toFixed(1)));return`${t(s)}/${t(e)}`}var xe=class extends B{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._fetchedAtMs=null;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._nowMs=Date.now()}static{this.styles=X`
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
      color: color-mix(in srgb, var(--warning-color, #d97706) 72%, var(--primary-text-color));
    }
    .lc-phase-pill.is-dark {
      color: color-mix(in srgb, var(--info-color, #5c6bc0) 68%, var(--primary-text-color));
    }
    :focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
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
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-light-cycle-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{if(this._nowMs=Date.now(),this._data?.next_transition_utc){let t=Date.parse(this._data.next_transition_utc);Number.isFinite(t)&&this._nowMs>=t+2e3&&(this._lastFetchKey="",this._maybeRefresh())}},3e4))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",a=this._hass?.states,o=this._data?.phase_entity_id||"",n=this._data?.status_entity_id||i,c=this._data?.next_transition_entity_id||"",l=this._data?.quiet_hours_entity_id||"",h=this._data?.grow_light_entity_id||"",d=o&&a?a[o]?.state??"":"",u=n&&a?a[n]?.state??"":"",g=n&&a?String(a[n]?.attributes?.is_lights_on??""):"",f=c&&a?a[c]?.state??"":"",y=l&&a?a[l]?.state??"":"",w=h&&a?a[h]?.state??"":"";return`${t}|${r}|${i}|${d}|${u}|${g}|${f}|${y}|${w}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/light_cycle",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let a=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=a;let o=Date.now();this._fetchedAtMs=o,this._nowMs=o,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=K(i),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_renderTimelineSvg(t,r,i){let a=`lc-clip-${t.entry_id||"default"}`,o=at(i),n=Li(i),c=o<kt+26?"start":o>kt+It-26?"end":"middle";return p`
      <div class="lc-svg-wrap">
        <svg
          class="lc-svg"
          viewBox="0 0 600 72"
          role="img"
          aria-label="${this._lbl("heading","24h Light Cycle")}"
        >
          <defs>
            <clipPath id="${a}">
              <rect
                x="${kt}"
                y="${Q}"
                width="${It}"
                height="${st}"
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
          <g clip-path="url(#${a})">
            <rect
              x="${kt}"
              y="${Q}"
              width="${It}"
              height="${st}"
              fill="#263159"
            ></rect>

            <!-- Lit segments (supports overnight wrap) -->
            ${r.litSegments.map(l=>{let h=at(l.startMin),d=Math.max(1,at(l.endMin)-h);return mt`<rect x="${h}" y="${Q}" width="${d}" height="${st}" fill="url(#lc-lit-grad)"></rect>`})}

            <!-- Sunrise ramp overlay -->
            ${r.sunriseSegments.map(l=>{let h=at(l.startMin),d=Math.max(2,at(l.endMin)-h);return mt`<rect x="${h}" y="${Q}" width="${d}" height="${st}" fill="url(#lc-sunrise-grad)"></rect>`})}

            <!-- Sunset ramp overlay -->
            ${r.sunsetSegments.map(l=>{let h=at(l.startMin),d=Math.max(2,at(l.endMin)-h);return mt`<rect x="${h}" y="${Q}" width="${d}" height="${st}" fill="url(#lc-sunset-grad)"></rect>`})}

            <!-- Pre-dark purge band (top ribbon before lights-off) -->
            ${r.purgeSegments.map(l=>{let h=at(l.startMin),d=Math.max(3,at(l.endMin)-h);return mt`<rect x="${h}" y="${Q}" width="${d}" height="6" fill="#00acc1" fill-opacity="0.92"></rect>`})}

            <!-- Quiet hours overlay (bottom ribbon) -->
            ${r.quietSegments.map(l=>{let h=at(l.startMin),d=Math.max(2,at(l.endMin)-h);return mt`<rect x="${h}" y="${Q+st-5}" width="${d}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`})}
          </g>

          <!-- Subtle outer border -->
          <rect
            x="${kt}"
            y="${Q}"
            width="${It}"
            height="${st}"
            rx="7"
            ry="7"
            fill="none"
            stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
            stroke-width="1"
          ></rect>

          <!-- Hour grid ticks -->
          ${[0,360,720,1080,1440].map(l=>{let h=at(l),d=`${String(l/60).padStart(2,"0")}:00`,u=l===0?"start":l===1440?"end":"middle";return mt`
              <line x1="${h}" y1="${Q+st}" x2="${h}" y2="${Q+st+4}" stroke="var(--divider-color, rgba(127, 127, 127, 0.5))" stroke-width="1"></line>
              <text x="${h}" y="${Q+st+17}" text-anchor="${u}" class="lc-axis-lbl">${d}</text>
            `})}

          <!-- Live wall-clock marker -->
          <line
            x1="${o}"
            y1="${Q-4}"
            x2="${o}"
            y2="${Q+st+3}"
            stroke="var(--primary-text-color, #111)"
            stroke-width="2"
          ></line>
          <circle
            cx="${o}"
            cy="${Q-4}"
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
    `}render(){if(this._error)return p`
        <ha-card>
          <div class="lc-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return p`
        <ha-card>
          <div class="lc-hint">
            ${this._loading?"Loading light cycle\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return p`
        <ha-card>
          <div class="lc-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.show_header!==!1,i=t.mode??"normal",a=$i(t),o=ki(t,this._nowMs,this._fetchedAtMs),n=Ci(t.hours_on??0,t.hours_off??24),c=Si(t,this._nowMs),l,h=_;if(i==="continuous_dark")l=`\u{1F319} ${this._lbl("continuous_dark","Continuous dark (0/24) \u2014 no scheduled switch")}`;else if(i==="continuous_light")l=`\u2600\uFE0F ${this._lbl("continuous_light","Continuous light (24/0) \u2014 no scheduled switch")}`;else{let w=!!t.is_lights_on,M=w?`\u2600\uFE0F ${this._lbl("day_period","Day period")}`:t.dark_period_light_leak_guard?`\u{1F6E1}\uFE0F ${this._lbl("dark_period_protected","Dark period protected")}`:`\u{1F319} ${this._lbl("dark_period","Dark period")}`,F=w&&t.is_dimmable&&typeof t.current_light_pct=="number"&&t.current_light_pct>0?` \xB7 ${Math.round(t.current_light_pct)}%`:"";l=`${M} (${n})${F}`;let A=t.next_transition_local||(t.next_transition_action==="off"?t.lights_off_time:t.lights_on_time)||"";if(A){let D=(t.next_transition_action==="off"?this._lbl("lights_off_at","Lights off at {time}"):this._lbl("lights_on_at","Lights on at {time}")).replace("{time}",A),S=c!==null?this._lbl("in_duration","in {duration}").replace("{duration}",wi(c)):"";h=p`
          <span class="lc-countdown">
            <strong>${D}</strong>${S?` (${S})`:""}
          </span>
        `}}let d=Math.round(t.sunrise_ramp_minutes??0),u=Math.round(t.sunset_ramp_minutes??0),g=i==="normal"&&!!t.is_dimmable&&(d>0||u>0),f=d>0&&u>0&&d!==u?`${d} / ${u} min`:`${d>0?d:u} min`,y=i==="normal"&&(t.pre_dark_purge_minutes??0)>0;return p`
      <ha-card>
        ${r?p`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading","24h Light Cycle")}
                </div>
                ${t.growbox?p`<span class="lc-tent-badge">${t.growbox}</span>`:_}
              </div>
            `:_}

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${i==="continuous_light"||t.is_lights_on?"is-day":"is-dark"}"
          >
            ${l}
          </span>
          ${h}
        </div>

        ${this._renderTimelineSvg(t,a,o)}

        <div class="lc-badges">
          ${i==="normal"&&t.lights_on_time&&t.lights_off_time?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${t.lights_on_time}–${t.lights_off_time}
                </span>
              `:_}
          ${t.dark_period_light_leak_guard?p`
                <span class="lc-chip is-guard">
                  🛡️ ${this._lbl("flowering_guard","Flowering dark guard")}
                </span>
              `:_}
          ${g?p`
                <span class="lc-chip">
                  ${this._lbl("ramp_label","Sunrise/Sunset ramp")}:
                  ${f}
                </span>
              `:_}
          ${y?p`
                <span class="lc-chip ${t.in_pre_dark_purge?"is-purge":""}">
                  <span class="lc-dot" style="background:#00acc1"></span>
                  ${this._lbl("purge_label","Pre-dark purge")}:
                  ${Math.round(t.pre_dark_purge_minutes??0)} min
                </span>
              `:_}
          ${t.quiet_hours_enabled?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#9575cd"></span>
                  ${this._lbl("quiet_hours_label","Quiet hours")}:
                  ${t.quiet_hours_start}–${t.quiet_hours_end}
                </span>
              `:_}
          ${t.inspection_light_active?p`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active","Inspection light active")}
                </span>
              `:_}
          ${t.thermal_shutoff_active?p`
                <span class="lc-chip is-danger">
                  🌡️ ${this._lbl("thermal_shutoff","Thermal shutoff (P0)")}
                </span>
              `:t.thermal_dimming_active?p`
                  <span class="lc-chip is-warn">
                    🌡️ ${this._lbl("thermal_dim","Thermal dimming")}
                  </span>
                `:_}
        </div>
      </ha-card>
    `}};V("kraut-control-light-cycle-card",xe);it({type:"kraut-control-light-cycle-card",name:"KrautControl 24h Light Cycle",description:"Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",preview:!0});function Sr(s,e){if(!s)return null;let t=Date.parse(s);if(!Number.isFinite(t))return null;let r=Math.max(1,Math.ceil((t-e)/6e4));if(r<60)return`${r} min`;let i=Math.floor(r/60),a=r%60;if(i<24)return a>0?`${i} h ${a} min`:`${i} h`;let o=Math.floor(i/24),n=i%24;return n>0?`${o} d ${n} h`:`${o} d`}function Mi(s){switch(s){case"P0":return"prio-p0";case"P1":return"prio-p1";case"P2":return"prio-p2";case"P3":return"prio-p3";case"P4":return"prio-p4";default:return"prio-none"}}var Lr=2500,Ti=3e4;function Ai(s){if(s===void 0)return"";let e=Number(s);return Number.isFinite(e)?String(Math.round(e*2)/2):s}var ye=class extends B{constructor(){super();this._hass=null;this._lastCoreWatchKey="";this._lastPowerWatchKey="";this._lastPowerRefreshMs=0;this._powerDebounceTimer=null;this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._actionError=null,this._openMenuId=null,this._busyIds=new Set,this._nowMs=Date.now()}static{this.styles=X`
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
      color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
    }
    .prio-p4 {
      background: color-mix(in srgb, #5c6bc0 18%, transparent);
      color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
    }
    button:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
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
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_actionError:{state:!0},_openMenuId:{state:!0},_busyIds:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-actuators-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._nowMs=Date.now(),this._hass&&!this._loading&&Date.now()>=this._retryAfterMs&&(typeof document>"u"||!document.hidden)&&this._maybeRefresh(!0)},Ti))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null),this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null)}setConfig(t){this._config=t||{},this._lastCoreWatchKey="",this._lastPowerWatchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){let t=this._data?.devices?.length??3;return Math.max(3,Math.min(10,1+t))}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeCoreWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",a=this._config.scope||"all",o=this._hass?.states,n=this._data?.status_entity_id||i,c=this._data?.lung_room_status_entity_id||"",l=[t,r,i,a];if(n&&o&&o[n]){let h=o[n];l.push(h?.state??"",String(h?.last_updated??""),String(h?.attributes?.reason_key??""),String(h?.attributes?.excluded_actuators_count??""),String(h?.attributes?.manual_override_active??""))}if(c&&o&&o[c]){let h=o[c];l.push(h?.state??"",String(h?.last_updated??""))}if(this._data?.devices&&o)for(let h of this._data.devices){let d=o[h.actuator_id];d&&l.push(`${h.actuator_id}=${d.state}:${String(d.attributes?.percentage??d.attributes?.brightness??"")}:${String(d.attributes?.hvac_action??"")}:${String(d.attributes?.temperature??"")}`)}return l.join("|")}_computePowerWatchKey(){let t=this._hass?.states;if(!this._data?.devices||!t)return"";let r=[],i=new Set;for(let a of this._data.devices){let o=a.power_sensor_entity_id;if(!o||i.has(o))continue;i.add(o);let n=t[o];n&&r.push(`${o}=${Ai(n.state)}`)}return r.join("|")}async _maybeRefresh(t=!1){if(!this._hass||typeof this._hass.callWS!="function")return;let r=this._computeCoreWatchKey(),i=this._computePowerWatchKey(),a=r!==this._lastCoreWatchKey,o=i!==this._lastPowerWatchKey;if(!t&&!a&&!o&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;if(!t&&!a&&o&&this._data!==null){let c=Date.now(),l=c-this._lastPowerRefreshMs;if(l<Lr){this._powerDebounceTimer===null&&(this._powerDebounceTimer=setTimeout(()=>{this._powerDebounceTimer=null,this._lastPowerRefreshMs=Date.now(),this._maybeRefresh(!0)},Lr-l));return}this._lastPowerRefreshMs=c}this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null),this._lastCoreWatchKey=r,this._lastPowerWatchKey=i;let n=++this._fetchSeq;this._loading=!0,this._error=null;try{let c={type:"kraut_control/actuator_overview",language:this._resolvedLang()};this._config.growbox&&(c.growbox=this._config.growbox),this._config.entity&&(c.entity_id=this._config.entity),this._config.scope&&(c.scope=this._config.scope);let l=await this._hass.callWS(c);if(n!==this._fetchSeq)return;this._data=l,this._nowMs=Date.now(),this._retryAfterMs=0,this._lastCoreWatchKey=this._computeCoreWatchKey(),this._lastPowerWatchKey=this._computePowerWatchKey()}catch(c){if(n!==this._fetchSeq)return;this._error=K(c),this._retryAfterMs=Date.now()+15e3}finally{n===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_openMoreInfo(t){this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}async _setExclusion(t,r,i){let a=this._data?.status_entity_id||this._config.entity;if(!this._hass||!a||this._busyIds.has(t))return;let o=new Set(this._busyIds);o.add(t),this._busyIds=o,this._actionError=null,this._openMenuId=null;let n={actuator_entity_id:t,excluded:r};r&&typeof i=="number"&&(n.duration_minutes=i);try{typeof this._hass.callService=="function"?await this._hass.callService("kraut_control","set_actuator_exclusion",n,{entity_id:a}):await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"set_actuator_exclusion",service_data:n,target:{entity_id:a}}),await this._maybeRefresh(!0)}catch(c){this._actionError=K(c)}finally{let c=new Set(this._busyIds);c.delete(t),this._busyIds=c}}_renderDeviceRow(t){let r=t.excluded,i=t.control_state==="manual_hold",a=t.control_state==="unavailable"||t.control_state==="mode_conflict",o=r?"ac-row is-excluded":i?"ac-row is-hold":a?"ac-row is-fault":"ac-row",n=this._busyIds.has(t.actuator_id),c=this._openMenuId===t.actuator_id,l=_;if(r){let d=Sr(t.excluded_until,this._nowMs),u=d?this._lbl("paused_remaining","Paused \xB7 {duration}").replace("{duration}",d):this._lbl("paused_indefinite","Paused \xB7 Manual");l=p`<span class="ac-badge is-amber">⏸ ${u}</span>`}else if(i){let d=Sr(t.manual_hold_until,this._nowMs),u=d?this._lbl("hold_remaining","Hold \xB7 {duration}").replace("{duration}",d):t.control_state_label;l=p`<span class="ac-badge is-amber">✋ ${u}</span>`}let h=t.has_command&&t.target_label&&t.target_label!=="\u2014";return p`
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
            ${r||i?p`
                  <button
                    type="button"
                    class="ac-btn is-resume"
                    ?disabled=${n}
                    @click=${()=>this._setExclusion(t.actuator_id,!1)}
                  >
                    ▶ ${this._lbl("resume_btn","Resume")}
                  </button>
                `:p`
                  <button
                    type="button"
                    class="ac-btn"
                    ?disabled=${n}
                    aria-expanded=${c?"true":"false"}
                    @click=${()=>{this._openMenuId=c?null:t.actuator_id}}
                  >
                    ⏸ ${this._lbl("pause_btn","Pause")}
                  </button>
                `}
          </div>
        </div>

        <div class="ac-details">
          <span class="ac-state-pill">
            ${t.actual_label}${h?` \u2192 ${t.target_label}`:""}
          </span>
          ${typeof t.power_w=="number"?p`<span class="ac-badge">${t.power_w} W</span>`:_}
          ${t.priority?p`
                <span class="ac-prio ${Mi(t.priority)}">
                  ${t.priority}
                </span>
              `:_}
          <span class="ac-reason">${t.reason_label}</span>
        </div>

        ${c?p`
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
            `:_}
      </div>
    `}render(){if(this._error)return p`
        <ha-card>
          <div class="ac-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return p`
        <ha-card>
          <div class="ac-hint">
            ${this._loading?"Loading regulated devices\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return p`
        <ha-card>
          <div class="ac-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.show_header!==!1,i=Array.isArray(t.devices)?t.devices:[],a=t.excluded_count??0,o=t.manual_hold_count??0;return p`
      <ha-card>
        ${r?p`
              <div class="ac-header">
                <div class="ac-title">
                  ⚙️ ${this._lbl("heading","Regulated Devices")}
                </div>
                ${t.growbox?p`<span class="ac-badge">${t.growbox}</span>`:_}
              </div>
            `:_}

        ${a>0||o>0?p`
              <div class="ac-summary-bar">
                ${a>0?p`
                      <span class="ac-badge is-amber">
                        ⏸
                        ${this._lbl("summary_excluded","{count} paused").replace("{count}",String(a))}
                      </span>
                    `:_}
                ${o>0?p`
                      <span class="ac-badge is-amber">
                        ✋
                        ${this._lbl("summary_holds","{count} manual hold").replace("{count}",String(o))}
                      </span>
                    `:_}
              </div>
            `:_}

        ${a>0?p`
              <div class="ac-safety-note">
                🛡️
                ${this._lbl("p0_safety_note","P0 emergency cutoffs (water leak, \u2265 43 \xB0C over-temp) remain active even while paused.")}
              </div>
            `:_}

        ${this._actionError?p`<div class="ac-error" role="alert">${this._actionError}</div>`:_}

        ${i.length===0?p`
              <div class="ac-hint">
                ${this._lbl("empty","No actuators configured for this growbox yet.")}
              </div>
            `:p`
              <div class="ac-list">
                ${i.map(n=>this._renderDeviceRow(n))}
              </div>
            `}
      </ha-card>
    `}};V("kraut-control-actuators-card",ye);it({type:"kraut-control-actuators-card",name:"KrautControl Regulated Devices",description:"Live overview of all regulated growbox, irrigation, and Lung-Room actuators with actual/target state, reason, P0\u2013P4 priority, and 1-click temporary exclusion.",preview:!0});var Ri=4,Ei=64,Cr=300,Pi=2e4,Mr={note:"#607d8b",watering_feeding:"#039be5",training:"#8e24aa",defoliation:"#43a047",transplant:"#8d6e63",ipm:"#fb8c00",milestone:"#fbc02d"};function $e(s,e){if(!s)return"";let t=Date.parse(s);if(!Number.isFinite(t))return s.slice(0,16).replace("T"," ");try{return new Intl.DateTimeFormat(e||"en",{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(t))}catch{return s.slice(0,16).replace("T"," ")}}function Wt(s){let e=[];return typeof s.canopy_temp_c=="number"&&Number.isFinite(s.canopy_temp_c)&&e.push(`${s.canopy_temp_c.toFixed(1)} \xB0C`),typeof s.canopy_rh_pct=="number"&&Number.isFinite(s.canopy_rh_pct)&&e.push(`${Math.round(s.canopy_rh_pct)}% RH`),typeof s.leaf_vpd_kpa=="number"&&Number.isFinite(s.leaf_vpd_kpa)&&e.push(`${s.leaf_vpd_kpa.toFixed(2)} kPa`),e.join(" \xB7 ")}var we=class extends B{constructor(){super();this._hass=null;this._loading=!1;this._fetchSeq=0;this._lastSignature="";this._retryAfterMs=0;this._objectUrls=new Map;this._mediaExpiry=new Map;this._retriedPaths=new Set;this._fetchQueue=[];this._queuedPaths=new Set;this._inFlightPaths=new Set;this._mediaGeneration=0;this._visiblePaths=new Set;this._intersectionObserver=null;this._observedElementPaths=new WeakMap;this._lightboxTrigger=null;this._onKeyDownBound=t=>{t.key==="Escape"&&this._lightbox?(t.preventDefault(),this._closeLightbox()):t.key==="ArrowLeft"&&this._lightbox?.snapshotIndex!=null?(t.preventDefault(),this._stepLightbox(-1)):t.key==="ArrowRight"&&this._lightbox?.snapshotIndex!=null&&(t.preventDefault(),this._stepLightbox(1))};this._config={},this._payload=null,this._selectedRunId=null,this._category="note",this._noteText="",this._photoMode="none",this._filter="all",this._newestFirst=!0,this._submitting=!1,this._downloading=!1,this._feedbackText="",this._feedbackKind="",this._error=null,this._mediaUrls={},this._lightbox=null}static{this.styles=X`
    :host {
      display: block;
    }
    ha-card {
      padding: 12px 14px;
      color: var(--primary-text-color);
      background: var(--ha-card-background, var(--card-background-color, #fff));
    }
    .jr-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .jr-title {
      font-size: 0.95rem;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .jr-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .jr-select {
      flex: 1 1 210px;
      min-height: 36px;
      padding: 6px 10px;
      border-radius: 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      color: var(--primary-text-color);
      font-size: 0.82rem;
      font-weight: 600;
    }
    .jr-dl-group {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    .jr-chip-btn {
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      color: var(--primary-text-color);
      border-radius: 999px;
      padding: 5px 10px;
      min-height: 30px;
      font-size: 0.74rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .jr-chip-btn:hover:not(:disabled) {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .jr-chip-btn.is-active {
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .jr-chip-btn:disabled {
      opacity: 0.52;
      cursor: not-allowed;
    }
    .jr-kpis {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 10px;
    }
    .jr-kpi {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 999px;
      font-size: 0.73rem;
      font-weight: 600;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
      color: var(--secondary-text-color);
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .jr-kpi.is-active-run {
      color: var(--success-color, #2e7d32);
      border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
      background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
    }
    .jr-composer {
      padding: 10px;
      border-radius: 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
      margin-bottom: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .jr-cat-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .jr-cat-pill {
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
      background: var(--ha-card-background, var(--card-background-color, #fff));
      color: var(--secondary-text-color);
      border-radius: 999px;
      padding: 4px 9px;
      font-size: 0.74rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .jr-cat-pill.is-selected {
      color: var(--primary-text-color);
      border-color: var(--cat-color, var(--primary-color, #03a9f4));
      background: color-mix(
        in srgb,
        var(--cat-color, var(--primary-color, #03a9f4)) 16%,
        transparent
      );
    }
    .jr-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--cat-color, var(--primary-color, #03a9f4));
      display: inline-block;
      flex-shrink: 0;
    }
    .jr-textarea {
      width: 100%;
      box-sizing: border-box;
      min-height: 58px;
      max-height: 160px;
      resize: vertical;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--ha-card-background, var(--card-background-color, #fff));
      color: var(--primary-text-color);
      font-family: inherit;
      font-size: 0.84rem;
      line-height: 1.4;
    }
    .jr-composer-foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .jr-photo-opts {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .jr-guard-note {
      font-size: 0.72rem;
      color: var(--secondary-text-color);
      padding: 3px 8px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent);
    }
    .jr-submit-btn {
      border: none;
      background: var(--primary-color, #03a9f4);
      color: var(--text-primary-color, #fff);
      border-radius: 999px;
      padding: 7px 14px;
      min-height: 34px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .jr-submit-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .jr-feedback {
      font-size: 0.76rem;
      padding: 5px 8px;
      border-radius: 8px;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
      color: var(--secondary-text-color);
    }
    .jr-feedback.is-ok {
      color: var(--success-color, #2e7d32);
    }
    .jr-feedback.is-warn {
      color: var(--warning-color, #e65100);
    }
    .jr-feedback.is-error {
      color: var(--error-color, #d9534f);
    }
    .jr-gallery-wrap {
      margin-bottom: 12px;
    }
    .jr-subhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 6px;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--secondary-text-color);
    }
    .jr-strip {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 4px;
      scrollbar-width: thin;
    }
    .jr-thumb-card {
      flex: 0 0 112px;
      border-radius: 9px;
      overflow: hidden;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      cursor: pointer;
      padding: 0;
      text-align: left;
      color: var(--primary-text-color);
    }
    .jr-thumb-card:hover {
      border-color: var(--primary-color, #03a9f4);
    }
    .jr-thumb-img {
      width: 112px;
      height: 76px;
      object-fit: cover;
      display: block;
      background: rgba(127, 127, 127, 0.15);
    }
    .jr-thumb-placeholder {
      width: 112px;
      height: 76px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.7rem;
      color: var(--secondary-text-color);
      background: rgba(127, 127, 127, 0.12);
    }
    .jr-thumb-meta {
      padding: 4px 6px;
      font-size: 0.68rem;
      line-height: 1.25;
      color: var(--secondary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .jr-run-notes {
      padding: 8px 10px;
      border-radius: 8px;
      border-left: 3px solid var(--primary-color, #03a9f4);
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      font-size: 0.8rem;
      margin-bottom: 10px;
      white-space: pre-wrap;
    }
    .jr-filters {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 8px;
    }
    .jr-filter-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .jr-timeline {
      display: flex;
      flex-direction: column;
      gap: 8px;
      position: relative;
    }
    .jr-item {
      display: flex;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    }
    .jr-item.is-phase {
      border-left: 3px solid var(--success-color, #43a047);
    }
    .jr-item.is-journal {
      border-left: 3px solid var(--cat-color, var(--primary-color, #03a9f4));
    }
    .jr-item.is-snapshot {
      border-left: 3px solid #26a69a;
    }
    .jr-item-body {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .jr-item-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 0.74rem;
      color: var(--secondary-text-color);
    }
    .jr-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 0.7rem;
      font-weight: 600;
      background: var(--ha-card-background, rgba(127, 127, 127, 0.12));
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
      color: var(--primary-text-color);
    }
    .jr-item-text {
      font-size: 0.84rem;
      line-height: 1.42;
      color: var(--primary-text-color);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .jr-climate-line {
      font-size: 0.73rem;
      color: var(--secondary-text-color);
    }
    .jr-inline-photo {
      flex: 0 0 72px;
      width: 72px;
      height: 54px;
      border-radius: 7px;
      overflow: hidden;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
      padding: 0;
      cursor: pointer;
      background: rgba(127, 127, 127, 0.14);
      align-self: center;
    }
    .jr-inline-photo img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .jr-empty {
      padding: 14px 10px;
      text-align: center;
      font-size: 0.82rem;
      color: var(--secondary-text-color);
    }
    .jr-lightbox-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(0, 0, 0, 0.82);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .jr-lightbox-dialog {
      max-width: min(920px, 96vw);
      max-height: 92vh;
      background: var(--ha-card-background, #1e1e1e);
      color: var(--primary-text-color, #fff);
      border-radius: 12px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
    }
    .jr-lightbox-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
    }
    .jr-lightbox-title {
      font-size: 0.88rem;
      font-weight: 600;
    }
    .jr-lightbox-sub {
      font-size: 0.75rem;
      color: var(--secondary-text-color);
    }
    .jr-lightbox-stage {
      background: #000;
      display: flex;
      align-items: center;
      justify-content: center;
      max-height: 74vh;
      overflow: hidden;
    }
    .jr-lightbox-stage img {
      max-width: 100%;
      max-height: 74vh;
      object-fit: contain;
      display: block;
    }
    .jr-lightbox-nav {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 14px;
      gap: 8px;
    }
    button:focus-visible,
    select:focus-visible,
    textarea:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }
  `}static{this.properties={_config:{state:!0},_payload:{state:!0},_selectedRunId:{state:!0},_category:{state:!0},_noteText:{state:!0},_photoMode:{state:!0},_filter:{state:!0},_newestFirst:{state:!0},_submitting:{state:!0},_downloading:{state:!0},_feedbackText:{state:!0},_feedbackKind:{state:!0},_error:{state:!0},_mediaUrls:{state:!0},_lightbox:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-journal-card"}}connectedCallback(){super.connectedCallback(),typeof window<"u"&&window.addEventListener("keydown",this._onKeyDownBound),this._payload?.found&&this.updateComplete.then(()=>{this.isConnected&&this._observeOrHydrateMedia()})}updated(){this.isConnected&&this._payload?.found&&this._observeOrHydrateMedia()}disconnectedCallback(){super.disconnectedCallback(),typeof window<"u"&&window.removeEventListener("keydown",this._onKeyDownBound),this._teardownMediaLoader()}_teardownMediaLoader(){this._mediaGeneration+=1,this._fetchQueue.length=0,this._queuedPaths.clear(),this._inFlightPaths.clear(),this._retriedPaths.clear(),this._visiblePaths.clear(),this._intersectionObserver&&(this._intersectionObserver.disconnect(),this._intersectionObserver=null),this._observedElementPaths=new WeakMap,this._revokeObjectUrls()}_revokeObjectUrls(){if(this._objectUrls.size===0)return;let t={...this._mediaUrls};for(let[r,i]of this._objectUrls.entries())typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(i),t[r]===i&&delete t[r],this._mediaExpiry.delete(r);this._objectUrls.clear(),this._mediaUrls=t}setConfig(t){this._config=t||{},this._lastSignature="",this._retryAfterMs=0,this._hass&&this._loadJournal(void 0,!0)}set hass(t){if(this._hass=t,!t)return;let r=this._stateSignature(t);(r!==this._lastSignature||!this._payload&&!this._loading&&Date.now()>=this._retryAfterMs)&&(this._lastSignature=r,this._loadJournal())}get hass(){return this._hass}getCardSize(){return 6}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_stateSignature(t){let r=this._resolvedLang(),i=this._payload?.status_entity_id||this._config.entity||"",a=this._payload?.phase_entity_id||"",o=i&&t.states?.[i]?.state||"",n=a&&t.states?.[a]?.state||"";return`${r}|${this._selectedRunId||""}|${o}|${n}`}async _loadJournal(t,r=!1){if(!this._hass||typeof this._hass.callWS!="function"||!r&&this._loading&&t===void 0)return;let i=++this._fetchSeq;this._loading=!0;try{let a={type:"kraut_control/journal",language:this._resolvedLang()};this._config.growbox&&(a.growbox=this._config.growbox),this._config.entity&&(a.entity_id=this._config.entity);let o=t!==void 0?t:this._selectedRunId;o&&(a.run_id=o);let n=await this._hass.callWS(a);if(i!==this._fetchSeq)return;let c=this._payload?.selected_run?.run_id||null,l=n.selected_run?.run_id||null;c&&l&&c!==l&&this._teardownMediaLoader(),this._payload=n,this._error=null,this._retryAfterMs=0,n.found&&n.selected_run&&(this._selectedRunId=n.selected_run.run_id,!n.can_capture_snapshot_now&&this._photoMode==="capture"&&(this._photoMode="none"),!n.has_latest_snapshot&&this._photoMode==="latest"&&(this._photoMode="none"),typeof IntersectionObserver!="function"&&this._hydrateMediaUrls(n)),this._hass&&(this._lastSignature=this._stateSignature(this._hass))}catch(a){if(i!==this._fetchSeq)return;this._error=K(a),this._retryAfterMs=Date.now()+15e3}finally{i===this._fetchSeq&&(this._loading=!1)}}_isMediaFresh(t){if(!this._mediaUrls[t])return!1;let r=this._mediaExpiry.get(t);return r===void 0||Date.now()<r-Pi}_touchObjectUrl(t){let r=this._objectUrls.get(t);r!==void 0&&(this._objectUrls.delete(t),this._objectUrls.set(t,r))}_storeObjectUrl(t,r){let i=this._objectUrls.get(t);i&&(typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(i),this._objectUrls.delete(t)),this._objectUrls.set(t,r);let a={...this._mediaUrls,[t]:r},o=this._lightbox?.path??null;for(;this._objectUrls.size>Ei;){let n=null;for(let l of this._objectUrls.keys())if(l!==t&&l!==o&&!this._visiblePaths.has(l)){n=l;break}if(n===null){for(let l of this._objectUrls.keys())if(l!==t&&l!==o){n=l;break}}if(n===null)break;let c=this._objectUrls.get(n);this._objectUrls.delete(n),c&&typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(c),a[n]===c&&delete a[n],this._mediaExpiry.delete(n)}this._mediaExpiry.delete(t),this._retriedPaths.delete(t),this._mediaUrls=a}_ensureIntersectionObserver(){return typeof IntersectionObserver!="function"?null:(this._intersectionObserver||(this._intersectionObserver=new IntersectionObserver(t=>{for(let r of t){let i=r.target.getAttribute("data-media-path");i&&(r.isIntersecting?(this._visiblePaths.add(i),this._enqueueMediaFetch(i)):this._visiblePaths.delete(i))}},{root:null,rootMargin:"200px 0px"})),this._intersectionObserver)}_observeOrHydrateMedia(){if(!this.isConnected||!this._payload?.found)return;let t=this._ensureIntersectionObserver();if(!t){this._hydrateMediaUrls(this._payload);return}let r=this.shadowRoot?.querySelectorAll("[data-media-path]");if(r)for(let i of r){let a=i.getAttribute("data-media-path");if(!a)continue;let o=this._observedElementPaths.get(i);o!==a&&(o!==void 0&&t.unobserve(i),this._observedElementPaths.set(i,a),t.observe(i))}}_hydrateMediaUrls(t){let r=new Set;for(let i of t.snapshots||[])i.image_url&&r.add(i.image_url);for(let i of t.timeline||[])i.image_url&&r.add(i.image_url);for(let i of r)this._enqueueMediaFetch(i)}_enqueueMediaFetch(t,r){if(!this._hass||!this.isConnected||!t)return;let i=!!r?.priority;if(!!!r?.forceRefresh&&this._isMediaFresh(t)){this._touchObjectUrl(t);return}if(!this._inFlightPaths.has(t)){if(this._queuedPaths.has(t)){if(i){let o=this._fetchQueue.indexOf(t);o>0&&(this._fetchQueue.splice(o,1),this._fetchQueue.unshift(t))}return}this._queuedPaths.add(t),i?this._fetchQueue.unshift(t):this._fetchQueue.push(t),this._drainFetchQueue()}}_drainFetchQueue(){if(!(!this._hass||!this.isConnected))for(;this._inFlightPaths.size<Ri&&this._fetchQueue.length>0;){let t=this._fetchQueue.shift();if(this._queuedPaths.delete(t),this._inFlightPaths.has(t))continue;this._inFlightPaths.add(t);let r=this._mediaGeneration;this._fetchMediaPath(t,r).finally(()=>{this._inFlightPaths.delete(t),r===this._mediaGeneration&&this.isConnected&&this._drainFetchQueue()})}}async _fetchMediaPath(t,r){if(!this._hass||r!==this._mediaGeneration||!this.isConnected)return null;try{if(typeof this._hass.fetchWithAuth=="function"){let i=await this._hass.fetchWithAuth(t);if(!i.ok||r!==this._mediaGeneration||!this.isConnected||typeof URL>"u"||typeof URL.createObjectURL!="function")return null;let a=await i.blob();if(r!==this._mediaGeneration||!this.isConnected)return null;let o=URL.createObjectURL(a);return r!==this._mediaGeneration||!this.isConnected?(typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(o),null):(this._storeObjectUrl(t,o),o)}if(typeof this._hass.callWS=="function"){let i=await this._hass.callWS({type:"auth/sign_path",path:t,expires:Cr});if(r===this._mediaGeneration&&this.isConnected&&i&&typeof i.path=="string"&&i.path)return this._mediaExpiry.set(t,Date.now()+Cr*1e3),this._retriedPaths.delete(t),this._mediaUrls={...this._mediaUrls,[t]:i.path},i.path}return null}catch{return null}}_onImageError(t){!t||this._retriedPaths.has(t)||(this._retriedPaths.add(t),this._enqueueMediaFetch(t,{priority:!0,forceRefresh:!0}))}_onRunSwitch(t){let i=t.target?.value||null;this._selectedRunId=i,this._feedbackText="",this._feedbackKind="",this._teardownMediaLoader(),this._loadJournal(i,!0)}async _onSubmitEntry(t){t.preventDefault();let r=this._payload,i=r?.status_entity_id||this._config.entity,a=this._noteText.trim(),o=r?.labels||{};if(!(!this._hass||!i||!a||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let n=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"add_journal_entry",target:{entity_id:i},service_data:{text:a,category:this._category,attach_snapshot:this._photoMode==="capture",use_latest_snapshot:this._photoMode==="latest"},return_response:!0}),l=(n?.response??n??{}).entry??{},h=String(l.snapshot_status||"");this._noteText="",this._photoMode="none",h==="dark_period_flowering_guard"?(this._feedbackText=o.saved_photo_blocked_flower||"Entry saved \u2014 live photo blocked during flowering dark period.",this._feedbackKind="is-warn"):h==="dark_period_guard"?(this._feedbackText=o.saved_photo_blocked_dark||"Entry saved \u2014 live photo skipped during lights-off.",this._feedbackKind="is-warn"):h==="captured"?(this._feedbackText=o.saved_with_photo||"Entry & photo saved.",this._feedbackKind="is-ok"):(this._feedbackText=o.saved_ok||"Entry saved.",this._feedbackKind="is-ok"),await this._loadJournal(r?.runs?.[0]?.run_id||null,!0)}catch(n){let c=K(n);this._feedbackText=`${o.save_error||"Could not save entry:"} ${c}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDownloadReport(t){let r=this._payload,i=r?.status_entity_id||this._config.entity,a=r?.selected_run,o=r?.labels||{};if(!(!this._hass||!i||!a||this._downloading)){this._downloading=!0,this._feedbackText=o.downloading||"Preparing report\u2026",this._feedbackKind="";try{let n=a.status==="active"?"current":a.run_id,c=await jt(this._hass,{entityId:i,growboxName:r.growbox||"Growbox",runSelection:n,format:t});this._feedbackText=(o.downloaded||"Downloaded {filename}").replace("{filename}",c.filename),this._feedbackKind="is-ok"}catch(n){let c=K(n);this._feedbackText=`${o.download_error||"Download failed:"} ${c}`,this._feedbackKind="is-error"}finally{this._downloading=!1}}}_setLightbox(t){if(!this._lightbox){let r=this.shadowRoot?.activeElement||(typeof document<"u"?document.activeElement:null);this._lightboxTrigger=r}this._lightbox=t,this.updateComplete.then(()=>{this.shadowRoot?.querySelector('[data-close-lightbox="true"]')?.focus?.()})}_closeLightbox(){this._lightbox=null;let t=this._lightboxTrigger;this._lightboxTrigger=null,t&&typeof t.focus=="function"&&this.updateComplete.then(()=>t.focus())}_openSnapshotLightbox(t){let i=(this._payload?.snapshots||[])[t];if(!i||!i.image_url)return;this._enqueueMediaFetch(i.image_url,{priority:!0});let o=(this._payload?.labels||{}).day_prefix||"Day",n=Wt(i),c=$e(i.captured_at,this._resolvedLang());this._setLightbox({path:i.image_url,title:`${o} ${i.run_day} \xB7 ${i.phase_label}`,subtitle:[c,n].filter(Boolean).join(" \xB7 "),snapshotIndex:t})}_openPhotoUrlLightbox(t){if(!t.image_url)return;let i=(this._payload?.snapshots||[]).findIndex(l=>l.image_url===t.image_url);if(i>=0){this._openSnapshotLightbox(i);return}this._enqueueMediaFetch(t.image_url,{priority:!0});let o=(this._payload?.labels||{}).day_prefix||"Day",n=Wt(t),c=$e(t.timestamp_utc,this._resolvedLang());this._setLightbox({path:t.image_url,title:`${o} ${t.run_day??1} \xB7 ${t.phase_label}`,subtitle:[c,n].filter(Boolean).join(" \xB7 "),snapshotIndex:null})}_openTimelapseLightbox(t){if(!t.timelapse_url)return;this._enqueueMediaFetch(t.timelapse_url,{priority:!0});let r=this._payload?.labels||{};this._setLightbox({path:t.timelapse_url,title:`${r.timelapse_title||"Run Timelapse"} \xB7 ${t.run_id}`,subtitle:`${t.snapshot_count} ${r.photos_unit||"photos"}`,snapshotIndex:null})}_stepLightbox(t){let r=this._lightbox,i=this._payload?.snapshots||[];if(!r||r.snapshotIndex==null||i.length<2)return;let a=(r.snapshotIndex+t+i.length)%i.length;this._openSnapshotLightbox(a)}_runOptionLabel(t,r){let i=t.status==="active"?r.status_active||"Active":r.status_completed||"Archived",a=t.run_name?` \u2014 ${t.run_name}`:"";return`${t.run_id}${a} (${i} \xB7 ${t.total_days} d)`}_renderComposer(t,r){let i=t.categories||[],a=!!t.can_capture_snapshot_now,o=!!t.has_camera,n=!!t.has_latest_snapshot,c=t.status_entity_id||this._config.entity,l=this._submitting||!this._noteText.trim()||!c;return p`
      <form class="jr-composer" @submit=${this._onSubmitEntry}>
        <div class="jr-cat-pills" role="group" aria-label=${r.category_label||"Category"}>
          ${i.map(h=>{let d=Mr[h.id]||"#607d8b",u=this._category===h.id;return p`
              <button
                type="button"
                class="jr-cat-pill ${u?"is-selected":""}"
                style="--cat-color: ${d}"
                data-journal-cat=${h.id}
                aria-pressed=${u?"true":"false"}
                @click=${()=>{this._category=h.id}}
              >
                <span class="jr-dot"></span>
                ${h.label}
              </button>
            `})}
        </div>

        <textarea
          class="jr-textarea"
          id="jr-note-input"
          aria-label=${r.note_placeholder||"Grow journal note"}
          maxlength="1000"
          placeholder=${r.note_placeholder||"Add a quick grow note (feeding, training, observation)\u2026"}
          .value=${this._noteText}
          @input=${h=>{this._noteText=h.target?.value||""}}
        ></textarea>

        <div class="jr-composer-foot">
          <div class="jr-photo-opts">
            ${a?p`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode==="capture"?"is-active":""}"
                    data-photo-mode="capture"
                    aria-pressed=${this._photoMode==="capture"?"true":"false"}
                    @click=${()=>{this._photoMode=this._photoMode==="capture"?"none":"capture"}}
                  >
                    📷 ${r.attach_live_photo||"Attach live photo"}
                  </button>
                `:o?p`
                    <span class="jr-guard-note" data-dark-guard="true">
                      🌙
                      ${t.dark_period_light_leak_guard?r.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":r.dark_guard_night||"Lights off \u2014 live photo disabled"}
                    </span>
                  `:_}
            ${n?p`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode==="latest"?"is-active":""}"
                    data-photo-mode="latest"
                    aria-pressed=${this._photoMode==="latest"?"true":"false"}
                    @click=${()=>{this._photoMode=this._photoMode==="latest"?"none":"latest"}}
                  >
                    🖼 ${r.link_latest_photo||"Link latest snapshot"}
                  </button>
                `:_}
          </div>

          <button type="submit" class="jr-submit-btn" ?disabled=${l}>
            ${this._submitting?r.saving||"Saving\u2026":r.add_btn||"Add entry"}
          </button>
        </div>
      </form>
    `}_renderGallery(t,r,i){if(!r.length&&!t.timelapse_url)return _;let a=i.day_prefix||"Day";return p`
      <div class="jr-gallery-wrap">
        <div class="jr-subhead">
          <span>📷 ${i.photos_heading||"Photo Timeline"} (${r.length})</span>
          ${t.timelapse_url?p`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-open-timelapse="true"
                  @click=${()=>this._openTimelapseLightbox(t)}
                >
                  ▶ ${i.play_timelapse||"Play Timelapse GIF"}
                </button>
              `:_}
        </div>
        ${r.length?p`
              <div class="jr-strip">
                ${r.map((o,n)=>{let c=o.image_url?this._mediaUrls[o.image_url]:null,l=Wt(o);return p`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-snap-idx=${String(n)}
                      data-media-path=${o.image_url||_}
                      @click=${()=>this._openSnapshotLightbox(n)}
                    >
                      ${c?p`<img
                            class="jr-thumb-img"
                            src=${c}
                            alt=${`${a} ${o.run_day} ${o.phase_label}`}
                            @error=${()=>this._onImageError(o.image_url)}
                          />`:p`<div class="jr-thumb-placeholder">📷 …</div>`}
                      <div class="jr-thumb-meta">
                        <strong>${a} ${o.run_day}</strong> · ${o.phase_label}
                      </div>
                      ${l?p`<div class="jr-thumb-meta">${l}</div>`:_}
                    </button>
                  `})}
              </div>
            `:_}
      </div>
    `}_renderTimelineItem(t,r){let i=this._resolvedLang(),a=$e(t.timestamp_utc,i),o=r.day_prefix||"Day",n=Wt(t),c=t.image_url?this._mediaUrls[t.image_url]:null;if(t.kind==="phase"){let h=t.duration_days!=null?`${t.duration_days} ${r.days_unit||"d"}`:r.phase_ongoing||"ongoing";return p`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">🌱 ${t.phase_label} · ${h}</span>
              <span>${a}</span>
            </div>
            ${t.custom_recipe_name?p`<div class="jr-climate-line">
                  ${r.recipe_label||"Recipe"}: ${t.custom_recipe_name}
                </div>`:_}
          </div>
        </div>
      `}if(t.kind==="snapshot")return p`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                📷 ${o} ${t.run_day??1} · ${t.phase_label}
              </span>
              <span>${a}</span>
            </div>
            ${n?p`<div class="jr-climate-line">${n}</div>`:_}
          </div>
          ${t.image_url?p`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${t.image_url}
                  aria-label=${r.open_photo||"Open photo"}
                  @click=${()=>this._openPhotoUrlLightbox(t)}
                >
                  ${c?p`<img
                        src=${c}
                        alt=${t.phase_label}
                        @error=${()=>this._onImageError(t.image_url)}
                      />`:p`<span>📷</span>`}
                </button>
              `:_}
        </div>
      `;let l=Mr[t.category||"note"]||"#607d8b";return p`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${l}"
        data-timeline-kind="journal"
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${l}"></span>
              ${t.category_label||t.category} · ${o} ${t.run_day??1} ·
              ${t.phase_label}
            </span>
            <span>${a}</span>
          </div>
          <div class="jr-item-text">${t.text}</div>
          ${n?p`<div class="jr-climate-line">${n}</div>`:_}
        </div>
        ${t.image_url?p`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${t.image_url}
                aria-label=${r.open_photo||"Open photo"}
                @click=${()=>this._openPhotoUrlLightbox(t)}
              >
                ${c?p`<img
                      src=${c}
                      alt=${t.phase_label}
                      @error=${()=>this._onImageError(t.image_url)}
                    />`:p`<span>📷</span>`}
              </button>
            `:_}
      </div>
    `}_renderLightbox(t){let r=this._lightbox;if(!r)return _;let i=this._payload?.snapshots||[],a=r.snapshotIndex!=null&&i.length>1;return p`
      <div
        class="jr-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="jr-lb-title"
        @click=${o=>{o.target===o.currentTarget&&this._closeLightbox()}}
      >
        <div class="jr-lightbox-dialog">
          <div class="jr-lightbox-head">
            <div>
              <div class="jr-lightbox-title" id="jr-lb-title">${r.title}</div>
              ${r.subtitle?p`<div class="jr-lightbox-sub">${r.subtitle}</div>`:_}
            </div>
            <button
              type="button"
              class="jr-chip-btn"
              data-close-lightbox="true"
              @click=${()=>{this._closeLightbox()}}
            >
              ✕ ${t.close||"Close"}
            </button>
          </div>
          <div class="jr-lightbox-stage">
            ${this._mediaUrls[r.path]?p`<img
                  src=${this._mediaUrls[r.path]}
                  alt=${r.title}
                  @error=${()=>this._onImageError(r.path)}
                />`:p`<div class="jr-thumb-placeholder">📷 …</div>`}
          </div>
          ${a?p`
                <div class="jr-lightbox-nav">
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${()=>this._stepLightbox(-1)}
                  >
                    ← ${t.prev||"Previous"}
                  </button>
                  <span class="jr-lightbox-sub">
                    ${(r.snapshotIndex??0)+1} / ${i.length}
                  </span>
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${()=>this._stepLightbox(1)}
                  >
                    ${t.next||"Next"} →
                  </button>
                </div>
              `:_}
        </div>
      </div>
    `}render(){let t=this._payload,r=t?.labels||{},i=this._config.show_header!==!1;if(this._error)return p`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;if(!t)return p`<ha-card><div class="jr-empty">${r.loading||"Loading journal\u2026"}</div></ha-card>`;if(!t.found||!t.selected_run)return p`
        <ha-card>
          <div class="jr-empty">
            ${t.empty_message||r.empty_no_growbox||"No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;let a=t.selected_run,o=t.runs||[a],n=t.timeline||[],c=this._filter==="all"?n:n.filter(d=>d.kind===this._filter),l=this._newestFirst?c:[...c].reverse(),h=this._downloading||!(t.status_entity_id||this._config.entity);return p`
      <ha-card>
        ${i?p`
              <div class="jr-header">
                <div class="jr-title">
                  📓 ${r.title||"Grow Journal & Timeline"} · ${t.growbox}
                </div>
              </div>
            `:_}

        <div class="jr-toolbar">
          <select
            class="jr-select"
            id="jr-run-select"
            aria-label=${r.run_switcher_label||"Select grow run"}
            .value=${a.run_id}
            @change=${this._onRunSwitch}
          >
            ${o.map(d=>p`
                <option value=${d.run_id} ?selected=${d.run_id===a.run_id}>
                  ${this._runOptionLabel(d,r)}
                </option>
              `)}
          </select>

          <div class="jr-dl-group">
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="markdown"
              ?disabled=${h}
              @click=${()=>this._onDownloadReport("markdown")}
            >
              ⬇ MD
            </button>
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="json"
              ?disabled=${h}
              @click=${()=>this._onDownloadReport("json")}
            >
              ⬇ JSON
            </button>
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="csv"
              ?disabled=${h}
              @click=${()=>this._onDownloadReport("csv")}
            >
              ⬇ CSV
            </button>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${a.status==="active"?"is-active-run":""}">
            ${a.status==="active"?`\u25CF ${a.active_phase_label||r.status_active||"Active"}`:`\u2713 ${r.status_completed||"Archived"}`}
          </span>
          <span class="jr-kpi">${r.day_prefix||"Day"} ${a.total_days}</span>
          ${a.flower_days>0?p`<span class="jr-kpi">🌸 ${a.flower_days} ${r.days_unit||"d"}</span>`:_}
          <span class="jr-kpi">⚡ ${a.total_energy_kwh} kWh</span>
          ${a.average_stability_score!=null?p`<span class="jr-kpi">🛡 ${a.average_stability_score}%</span>`:_}
          <span class="jr-kpi">📝 ${a.journal_count}</span>
          <span class="jr-kpi">📷 ${a.snapshot_count}</span>
        </div>

        ${a.status==="active"?this._renderComposer(t,r):_}

        ${this._feedbackText?p`<div class="jr-feedback ${this._feedbackKind}" role="status">
              ${this._feedbackText}
            </div>`:_}

        ${a.notes?p`<div class="jr-run-notes">
              <strong>${r.closing_notes||"Closing notes"}:</strong> ${a.notes}
            </div>`:_}

        ${this._renderGallery(a,t.snapshots||[],r)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${[["all",r.filter_all||"All"],["journal",r.filter_notes||"Notes"],["phase",r.filter_phases||"Phases"],["snapshot",r.filter_photos||"Photos"]].map(([d,u])=>p`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter===d?"is-active":""}"
                  data-filter=${d}
                  aria-pressed=${this._filter===d?"true":"false"}
                  @click=${()=>{this._filter=d}}
                >
                  ${u}
                </button>
              `)}
          </div>
          <button
            type="button"
            class="jr-chip-btn"
            data-toggle-sort="true"
            aria-pressed=${this._newestFirst?"true":"false"}
            @click=${()=>{this._newestFirst=!this._newestFirst}}
          >
            ${this._newestFirst?`\u2193 ${r.sort_newest||"Newest"}`:`\u2191 ${r.sort_oldest||"Oldest"}`}
          </button>
        </div>

        ${l.length?p`
              <div class="jr-timeline">
                ${l.map(d=>this._renderTimelineItem(d,r))}
              </div>
            `:p`<div class="jr-empty">${r.empty_timeline||"No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(r)}
    `}};V("kraut-control-journal-card",we);it({type:"kraut-control-journal-card",name:"KrautControl Grow Journal & Photo Timeline",description:"Run switcher, quick-add grow notes with automatic climate context, authenticated camera snapshot gallery, timelapse viewer, and 1-click report downloads.",preview:!0});
