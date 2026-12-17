// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function U(a,e){typeof customElements<"u"&&!customElements.get(a)&&customElements.define(a,e)}function Q(a){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(e=>e.type===a.type)||window.customCards.push(a))}function ae(a,e){let t=a?.language||e?.locale?.language||e?.language;return typeof t=="string"&&t.trim()?t.trim():void 0}var ee=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config"},i=ae(e,t);i&&(r.language=i);let s=await t.callWS(r);return e?.title?{...s,title:e.title}:s}},re=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config",view:e?.view||"growbox"};e?.growbox&&(r.growbox=e.growbox);let i=ae(e,t);return i&&(r.language=i),{...await t.callWS(r),...e?.title?{title:e.title}:{},...e?.icon?{icon:e.icon}:{},...e?.path?{path:e.path}:{}}}},ie=class extends HTMLElement{static async generate(e,t){let r={type:"kraut_control/dashboard_config",section:e?.section||"cockpit"};e?.growbox&&(r.growbox=e.growbox),e?.room&&(r.room=e.room);let i=ae(e,t);i&&(r.language=i);let s=await t.callWS(r);return typeof e?.column_span=="number"&&Number.isInteger(e.column_span)&&e.column_span>0?{...s,column_span:e.column_span}:s}};U("ll-strategy-dashboard-kraut-control",ee);U("ll-strategy-view-kraut-control",re);U("ll-strategy-section-kraut-control",ie);var Gt=globalThis,Wt=Gt.ShadowRoot&&(Gt.ShadyCSS===void 0||Gt.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,se=Symbol(),Ie=new WeakMap,jt=class{constructor(e,t,r){if(this._$cssResult$=!0,r!==se)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=e,this.t=t}get styleSheet(){let e=this.o,t=this.t;if(Wt&&e===void 0){let r=t!==void 0&&t.length===1;r&&(e=Ie.get(t)),e===void 0&&((this.o=e=new CSSStyleSheet).replaceSync(this.cssText),r&&Ie.set(t,e))}return e}toString(){return this.cssText}},De=a=>new jt(typeof a=="string"?a:a+"",void 0,se),N=(a,...e)=>{let t=a.length===1?a[0]:e.reduce((r,i,s)=>r+(o=>{if(o._$cssResult$===!0)return o.cssText;if(typeof o=="number")return o;throw Error("Value passed to 'css' function must be a 'css' function result: "+o+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(i)+a[s+1],a[0]);return new jt(t,a,se)},Fe=(a,e)=>{if(Wt)a.adoptedStyleSheets=e.map(t=>t instanceof CSSStyleSheet?t:t.styleSheet);else for(let t of e){let r=document.createElement("style"),i=Gt.litNonce;i!==void 0&&r.setAttribute("nonce",i),r.textContent=t.cssText,a.appendChild(r)}},oe=Wt?a=>a:a=>a instanceof CSSStyleSheet?(e=>{let t="";for(let r of e.cssRules)t+=r.cssText;return De(t)})(a):a;var{is:qr,defineProperty:Vr,getOwnPropertyDescriptor:Zr,getOwnPropertyNames:Yr,getOwnPropertySymbols:Qr,getPrototypeOf:Jr}=Object,qt=globalThis,Ne=qt.trustedTypes,Xr=Ne?Ne.emptyScript:"",ti=qt.reactiveElementPolyfillSupport,It=(a,e)=>a,ne={toAttribute(a,e){switch(e){case Boolean:a=a?Xr:null;break;case Object:case Array:a=a==null?a:JSON.stringify(a)}return a},fromAttribute(a,e){let t=a;switch(e){case Boolean:t=a!==null;break;case Number:t=a===null?null:Number(a);break;case Object:case Array:try{t=JSON.parse(a)}catch{t=null}}return t}},ze=(a,e)=>!qr(a,e),He={attribute:!0,type:String,converter:ne,reflect:!1,useDefault:!1,hasChanged:ze};Symbol.metadata??=Symbol("metadata"),qt.litPropertyMetadata??=new WeakMap;var pt=class extends HTMLElement{static addInitializer(e){this._$Ei(),(this.l??=[]).push(e)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(e,t=He){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(e)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(e,t),!t.noAccessor){let r=Symbol(),i=this.getPropertyDescriptor(e,r,t);i!==void 0&&Vr(this.prototype,e,i)}}static getPropertyDescriptor(e,t,r){let{get:i,set:s}=Zr(this.prototype,e)??{get(){return this[t]},set(o){this[t]=o}};return{get:i,set(o){let n=i?.call(this);s?.call(this,o),this.requestUpdate(e,n,r)},configurable:!0,enumerable:!0}}static getPropertyOptions(e){return this.elementProperties.get(e)??He}static _$Ei(){if(this.hasOwnProperty(It("elementProperties")))return;let e=Jr(this);e.finalize(),e.l!==void 0&&(this.l=[...e.l]),this.elementProperties=new Map(e.elementProperties)}static finalize(){if(this.hasOwnProperty(It("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(It("properties"))){let t=this.properties,r=[...Yr(t),...Qr(t)];for(let i of r)this.createProperty(i,t[i])}let e=this[Symbol.metadata];if(e!==null){let t=litPropertyMetadata.get(e);if(t!==void 0)for(let[r,i]of t)this.elementProperties.set(r,i)}this._$Eh=new Map;for(let[t,r]of this.elementProperties){let i=this._$Eu(t,r);i!==void 0&&this._$Eh.set(i,t)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(e){let t=[];if(Array.isArray(e)){let r=new Set(e.flat(1/0).reverse());for(let i of r)t.unshift(oe(i))}else e!==void 0&&t.push(oe(e));return t}static _$Eu(e,t){let r=t.attribute;return r===!1?void 0:typeof r=="string"?r:typeof e=="string"?e.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(e=>this.enableUpdating=e),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(e=>e(this))}addController(e){(this._$EO??=new Set).add(e),this.renderRoot!==void 0&&this.isConnected&&e.hostConnected?.()}removeController(e){this._$EO?.delete(e)}_$E_(){let e=new Map,t=this.constructor.elementProperties;for(let r of t.keys())this.hasOwnProperty(r)&&(e.set(r,this[r]),delete this[r]);e.size>0&&(this._$Ep=e)}createRenderRoot(){let e=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return Fe(e,this.constructor.elementStyles),e}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(e=>e.hostConnected?.())}enableUpdating(e){}disconnectedCallback(){this._$EO?.forEach(e=>e.hostDisconnected?.())}attributeChangedCallback(e,t,r){this._$AK(e,r)}_$ET(e,t){let r=this.constructor.elementProperties.get(e),i=this.constructor._$Eu(e,r);if(i!==void 0&&r.reflect===!0){let s=(r.converter?.toAttribute!==void 0?r.converter:ne).toAttribute(t,r.type);this._$Em=e,s==null?this.removeAttribute(i):this.setAttribute(i,s),this._$Em=null}}_$AK(e,t){let r=this.constructor,i=r._$Eh.get(e);if(i!==void 0&&this._$Em!==i){let s=r.getPropertyOptions(i),o=typeof s.converter=="function"?{fromAttribute:s.converter}:s.converter?.fromAttribute!==void 0?s.converter:ne;this._$Em=i;let n=o.fromAttribute(t,s.type);this[i]=n??this._$Ej?.get(i)??n,this._$Em=null}}requestUpdate(e,t,r,i=!1,s){if(e!==void 0){let o=this.constructor;if(i===!1&&(s=this[e]),r??=o.getPropertyOptions(e),!((r.hasChanged??ze)(s,t)||r.useDefault&&r.reflect&&s===this._$Ej?.get(e)&&!this.hasAttribute(o._$Eu(e,r))))return;this.C(e,t,r)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(e,t,{useDefault:r,reflect:i,wrapped:s},o){r&&!(this._$Ej??=new Map).has(e)&&(this._$Ej.set(e,o??t??this[e]),s!==!0||o!==void 0)||(this._$AL.has(e)||(this.hasUpdated||r||(t=void 0),this._$AL.set(e,t)),i===!0&&this._$Em!==e&&(this._$Eq??=new Set).add(e))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(t){Promise.reject(t)}let e=this.scheduleUpdate();return e!=null&&await e,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[i,s]of this._$Ep)this[i]=s;this._$Ep=void 0}let r=this.constructor.elementProperties;if(r.size>0)for(let[i,s]of r){let{wrapped:o}=s,n=this[i];o!==!0||this._$AL.has(i)||n===void 0||this.C(i,void 0,s,n)}}let e=!1,t=this._$AL;try{e=this.shouldUpdate(t),e?(this.willUpdate(t),this._$EO?.forEach(r=>r.hostUpdate?.()),this.update(t)):this._$EM()}catch(r){throw e=!1,this._$EM(),r}e&&this._$AE(t)}willUpdate(e){}_$AE(e){this._$EO?.forEach(t=>t.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(e)),this.updated(e)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(e){return!0}update(e){this._$Eq&&=this._$Eq.forEach(t=>this._$ET(t,this[t])),this._$EM()}updated(e){}firstUpdated(e){}};pt.elementStyles=[],pt.shadowRootOptions={mode:"open"},pt[It("elementProperties")]=new Map,pt[It("finalized")]=new Map,ti?.({ReactiveElement:pt}),(qt.reactiveElementVersions??=[]).push("2.1.2");var ge=globalThis,Oe=a=>a,Vt=ge.trustedTypes,Ue=Vt?Vt.createPolicy("lit-html",{createHTML:a=>a}):void 0,Ve="$lit$",ft=`lit$${Math.random().toFixed(9).slice(2)}$`,Ze="?"+ft,ei=`<${Ze}>`,vt=document,Ft=()=>vt.createComment(""),Nt=a=>a===null||typeof a!="object"&&typeof a!="function",fe=Array.isArray,ri=a=>fe(a)||typeof a?.[Symbol.iterator]=="function",le=`[ 	
\f\r]`,Dt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,Ke=/-->/g,Be=/>/g,_t=RegExp(`>|${le}(?:([^\\s"'>=/]+)(${le}*=${le}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),Ge=/'/g,We=/"/g,Ye=/^(?:script|style|textarea|title)$/i,me=a=>(e,...t)=>({_$litType$:a,strings:e,values:t}),p=me(1),xt=me(2),_a=me(3),ht=Symbol.for("lit-noChange"),f=Symbol.for("lit-nothing"),qe=new WeakMap,bt=vt.createTreeWalker(vt,129);function Qe(a,e){if(!fe(a)||!a.hasOwnProperty("raw"))throw Error("invalid template strings array");return Ue!==void 0?Ue.createHTML(e):e}var ii=(a,e)=>{let t=a.length-1,r=[],i,s=e===2?"<svg>":e===3?"<math>":"",o=Dt;for(let n=0;n<t;n++){let c=a[n],l,u,d=-1,h=0;for(;h<c.length&&(o.lastIndex=h,u=o.exec(c),u!==null);)h=o.lastIndex,o===Dt?u[1]==="!--"?o=Ke:u[1]!==void 0?o=Be:u[2]!==void 0?(Ye.test(u[2])&&(i=RegExp("</"+u[2],"g")),o=_t):u[3]!==void 0&&(o=_t):o===_t?u[0]===">"?(o=i??Dt,d=-1):u[1]===void 0?d=-2:(d=o.lastIndex-u[2].length,l=u[1],o=u[3]===void 0?_t:u[3]==='"'?We:Ge):o===We||o===Ge?o=_t:o===Ke||o===Be?o=Dt:(o=_t,i=void 0);let g=o===_t&&a[n+1].startsWith("/>")?" ":"";s+=o===Dt?c+ei:d>=0?(r.push(l),c.slice(0,d)+Ve+c.slice(d)+ft+g):c+ft+(d===-2?n:g)}return[Qe(a,s+(a[t]||"<?>")+(e===2?"</svg>":e===3?"</math>":"")),r]},Ht=class a{constructor({strings:e,_$litType$:t},r){let i;this.parts=[];let s=0,o=0,n=e.length-1,c=this.parts,[l,u]=ii(e,t);if(this.el=a.createElement(l,r),bt.currentNode=this.el.content,t===2||t===3){let d=this.el.content.firstChild;d.replaceWith(...d.childNodes)}for(;(i=bt.nextNode())!==null&&c.length<n;){if(i.nodeType===1){if(i.hasAttributes())for(let d of i.getAttributeNames())if(d.endsWith(Ve)){let h=u[o++],g=i.getAttribute(d).split(ft),m=/([.?@])?(.*)/.exec(h);c.push({type:1,index:s,name:m[2],strings:g,ctor:m[1]==="."?de:m[1]==="?"?pe:m[1]==="@"?he:Ct}),i.removeAttribute(d)}else d.startsWith(ft)&&(c.push({type:6,index:s}),i.removeAttribute(d));if(Ye.test(i.tagName)){let d=i.textContent.split(ft),h=d.length-1;if(h>0){i.textContent=Vt?Vt.emptyScript:"";for(let g=0;g<h;g++)i.append(d[g],Ft()),bt.nextNode(),c.push({type:2,index:++s});i.append(d[h],Ft())}}}else if(i.nodeType===8)if(i.data===Ze)c.push({type:2,index:s});else{let d=-1;for(;(d=i.data.indexOf(ft,d+1))!==-1;)c.push({type:7,index:s}),d+=ft.length-1}s++}}static createElement(e,t){let r=vt.createElement("template");return r.innerHTML=e,r}};function Lt(a,e,t=a,r){if(e===ht)return e;let i=r!==void 0?t._$Co?.[r]:t._$Cl,s=Nt(e)?void 0:e._$litDirective$;return i?.constructor!==s&&(i?._$AO?.(!1),s===void 0?i=void 0:(i=new s(a),i._$AT(a,t,r)),r!==void 0?(t._$Co??=[])[r]=i:t._$Cl=i),i!==void 0&&(e=Lt(a,i._$AS(a,e.values),i,r)),e}var ce=class{constructor(e,t){this._$AV=[],this._$AN=void 0,this._$AD=e,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(e){let{el:{content:t},parts:r}=this._$AD,i=(e?.creationScope??vt).importNode(t,!0);bt.currentNode=i;let s=bt.nextNode(),o=0,n=0,c=r[0];for(;c!==void 0;){if(o===c.index){let l;c.type===2?l=new zt(s,s.nextSibling,this,e):c.type===1?l=new c.ctor(s,c.name,c.strings,this,e):c.type===6&&(l=new ue(s,this,e)),this._$AV.push(l),c=r[++n]}o!==c?.index&&(s=bt.nextNode(),o++)}return bt.currentNode=vt,i}p(e){let t=0;for(let r of this._$AV)r!==void 0&&(r.strings!==void 0?(r._$AI(e,r,t),t+=r.strings.length-2):r._$AI(e[t])),t++}},zt=class a{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(e,t,r,i){this.type=2,this._$AH=f,this._$AN=void 0,this._$AA=e,this._$AB=t,this._$AM=r,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let e=this._$AA.parentNode,t=this._$AM;return t!==void 0&&e?.nodeType===11&&(e=t.parentNode),e}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(e,t=this){e=Lt(this,e,t),Nt(e)?e===f||e==null||e===""?(this._$AH!==f&&this._$AR(),this._$AH=f):e!==this._$AH&&e!==ht&&this._(e):e._$litType$!==void 0?this.$(e):e.nodeType!==void 0?this.T(e):ri(e)?this.k(e):this._(e)}O(e){return this._$AA.parentNode.insertBefore(e,this._$AB)}T(e){this._$AH!==e&&(this._$AR(),this._$AH=this.O(e))}_(e){this._$AH!==f&&Nt(this._$AH)?this._$AA.nextSibling.data=e:this.T(vt.createTextNode(e)),this._$AH=e}$(e){let{values:t,_$litType$:r}=e,i=typeof r=="number"?this._$AC(e):(r.el===void 0&&(r.el=Ht.createElement(Qe(r.h,r.h[0]),this.options)),r);if(this._$AH?._$AD===i)this._$AH.p(t);else{let s=new ce(i,this),o=s.u(this.options);s.p(t),this.T(o),this._$AH=s}}_$AC(e){let t=qe.get(e.strings);return t===void 0&&qe.set(e.strings,t=new Ht(e)),t}k(e){fe(this._$AH)||(this._$AH=[],this._$AR());let t=this._$AH,r,i=0;for(let s of e)i===t.length?t.push(r=new a(this.O(Ft()),this.O(Ft()),this,this.options)):r=t[i],r._$AI(s),i++;i<t.length&&(this._$AR(r&&r._$AB.nextSibling,i),t.length=i)}_$AR(e=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);e!==this._$AB;){let r=Oe(e).nextSibling;Oe(e).remove(),e=r}}setConnected(e){this._$AM===void 0&&(this._$Cv=e,this._$AP?.(e))}},Ct=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(e,t,r,i,s){this.type=1,this._$AH=f,this._$AN=void 0,this.element=e,this.name=t,this._$AM=i,this.options=s,r.length>2||r[0]!==""||r[1]!==""?(this._$AH=Array(r.length-1).fill(new String),this.strings=r):this._$AH=f}_$AI(e,t=this,r,i){let s=this.strings,o=!1;if(s===void 0)e=Lt(this,e,t,0),o=!Nt(e)||e!==this._$AH&&e!==ht,o&&(this._$AH=e);else{let n=e,c,l;for(e=s[0],c=0;c<s.length-1;c++)l=Lt(this,n[r+c],t,c),l===ht&&(l=this._$AH[c]),o||=!Nt(l)||l!==this._$AH[c],l===f?e=f:e!==f&&(e+=(l??"")+s[c+1]),this._$AH[c]=l}o&&!i&&this.j(e)}j(e){e===f?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,e??"")}},de=class extends Ct{constructor(){super(...arguments),this.type=3}j(e){this.element[this.name]=e===f?void 0:e}},pe=class extends Ct{constructor(){super(...arguments),this.type=4}j(e){this.element.toggleAttribute(this.name,!!e&&e!==f)}},he=class extends Ct{constructor(e,t,r,i,s){super(e,t,r,i,s),this.type=5}_$AI(e,t=this){if((e=Lt(this,e,t,0)??f)===ht)return;let r=this._$AH,i=e===f&&r!==f||e.capture!==r.capture||e.once!==r.once||e.passive!==r.passive,s=e!==f&&(r===f||i);i&&this.element.removeEventListener(this.name,this,r),s&&this.element.addEventListener(this.name,this,e),this._$AH=e}handleEvent(e){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,e):this._$AH.handleEvent(e)}},ue=class{constructor(e,t,r){this.element=e,this.type=6,this._$AN=void 0,this._$AM=t,this.options=r}get _$AU(){return this._$AM._$AU}_$AI(e){Lt(this,e)}};var ai=ge.litHtmlPolyfillSupport;ai?.(Ht,zt),(ge.litHtmlVersions??=[]).push("3.3.3");var Je=(a,e,t)=>{let r=t?.renderBefore??e,i=r._$litPart$;if(i===void 0){let s=t?.renderBefore??null;r._$litPart$=i=new zt(e.insertBefore(Ft(),s),s,void 0,t??{})}return i._$AI(a),i};var _e=globalThis,H=class extends pt{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let e=super.createRenderRoot();return this.renderOptions.renderBefore??=e.firstChild,e}update(e){let t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(e),this._$Do=Je(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return ht}};H._$litElement$=!0,H.finalized=!0,_e.litElementHydrateSupport?.({LitElement:H});var si=_e.litElementPolyfillSupport;si?.({LitElement:H});(_e.litElementVersions??=[]).push("4.2.2");function O(a,e="Unknown error"){if(a instanceof Error)return a.message.trim()||a.name||e;if(typeof a=="string")return a.trim()||e;if(a&&typeof a=="object"){let t=a;if(typeof t.message=="string"&&t.message.trim())return t.message.trim();let r=t.error;if(r&&typeof r=="object"){let i=r.message;if(typeof i=="string"&&i.trim())return i.trim()}if(typeof r=="string"&&r.trim())return r.trim();if(typeof t.code=="string"&&t.code.trim())return t.code.trim();try{let i=JSON.stringify(a);if(i&&i!=="{}")return i}catch{}}return e}var J=N`
  :host {
    display: block;

    /* HA-native typography scale with readable >= 12px floor (W-46 / W-34) */
    --kc-font-xs: max(12px, var(--ha-font-size-s, 0.78rem));
    --kc-font-s: max(12.5px, var(--ha-font-size-s, 0.8125rem));
    --kc-font-m: var(--ha-font-size-m, 0.875rem);
    --kc-font-l: var(--ha-font-size-l, 1rem);
    --kc-font-xl: var(--ha-font-size-xl, 1.25rem);
    --kc-card-title-size: var(--ha-font-size-l, 1rem);
    --kc-hero-title-size: min(
      1.35rem,
      var(--ha-card-header-font-size, var(--ha-font-size-xl, 1.25rem))
    );

    --kc-lh-tight: var(--ha-line-height-condensed, 1.28);
    --kc-lh-normal: var(--ha-line-height-normal, 1.45);

    /* Radii, spacing & surfaces */
    --kc-radius-s: 6px;
    --kc-radius-m: 10px;
    --kc-radius-l: 12px;
    --kc-radius-pill: 999px;

    --kc-divider: var(--divider-color, rgba(127, 127, 127, 0.24));
    --kc-border-strong: var(--divider-color, rgba(127, 127, 127, 0.36));
    --kc-surface-card: var(--ha-card-background, var(--card-background-color, #fff));
    --kc-surface-subtle: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    --kc-hover-bg: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent);
    --kc-focus-ring: 2px solid var(--primary-color, #03a9f4);
  }

  :focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
`,Mt=N`
  .kc-select {
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    min-height: 40px;
    height: 40px;
    padding: 0 36px 0 12px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.36));
    background-color: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2378828e' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 11px center;
    background-size: 16px 16px;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .kc-select:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--primary-color, #03a9f4));
    outline-offset: 2px;
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`,mt=N`
  .kc-divider-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
  }

  .kc-divider-item {
    padding: 10px 6px;
    border-top: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: transparent;
    transition: background-color 0.15s ease;
  }

  .kc-divider-item:first-child {
    border-top: none;
    padding-top: 4px;
  }

  .kc-divider-item:hover {
    background: var(--kc-hover-bg, color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent));
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-warn {
    background: color-mix(in srgb, var(--warning-color, #ff9800) 9%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 9%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }
`,lt=N`
  .kc-alert {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: var(--kc-lh-normal, 1.45);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
  }

  .kc-alert.is-error {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 45%, transparent);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    color: var(--error-color, #d9534f);
  }

  .kc-alert.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ff9800) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-alert-dismiss {
    appearance: none;
    background: transparent;
    border: none;
    color: inherit;
    font-size: 0.9rem;
    line-height: 1;
    padding: 2px 4px;
    cursor: pointer;
    border-radius: 4px;
    opacity: 0.78;
    flex-shrink: 0;
  }

  .kc-alert-dismiss:hover {
    opacity: 1;
    background: rgba(127, 127, 127, 0.16);
  }
`;var Xe="kc-fallback-toast",Tt=null;function oi(){return typeof document>"u"?!1:!!document.querySelector("home-assistant")}function ni(){Tt!==null&&(clearTimeout(Tt),Tt=null),typeof document<"u"&&document.getElementById(Xe)?.remove()}function li(a,e,t){if(typeof document>"u"||!document.body)return;ni();let r=document.createElement("div");r.id=Xe,r.className=`kc-fallback-toast is-${e}`,r.setAttribute("role","status"),r.setAttribute("aria-live","polite"),r.textContent=a;let i=e==="success"?"var(--success-color, #2e7d32)":e==="warning"?"var(--warning-color, #ed6c02)":e==="error"?"var(--error-color, #d32f2f)":"var(--primary-color, #03a9f4)";r.style.cssText=["position: fixed","bottom: 20px","left: 50%","transform: translateX(-50%)","z-index: 9999","max-width: min(92vw, 460px)","padding: 10px 16px","border-radius: 10px","background: var(--card-background-color, #1f242c)","color: var(--primary-text-color, #f5f5f5)",`border-left: 4px solid ${i}`,"box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28)","font-size: 0.875rem","line-height: 1.4","pointer-events: auto"].join("; "),document.body.appendChild(r),t>0&&typeof setTimeout=="function"&&(Tt=setTimeout(()=>{Tt=null,r.remove()},t),Tt.unref?.())}function X(a,e={}){let t=String(a??"").trim();if(!t)return;let r=typeof e.durationMs=="number"&&e.durationMs>=0?e.durationMs:4e3,i=e.kind??"info",s=()=>typeof CustomEvent>"u"?null:new CustomEvent("hass-notification",{bubbles:!0,composed:!0,detail:{message:t,duration:r}}),o=!1,n=e.host;if(n&&typeof n.dispatchEvent=="function"){let c=s();c&&(n.dispatchEvent(c),typeof Node<"u"&&n instanceof Node&&n.isConnected&&(o=!0))}if(!o&&typeof window<"u"&&typeof window.dispatchEvent=="function"){let c=s();c&&window.dispatchEvent(c)}!e.disableFallback&&!oi()&&li(t,i,r)}var tr={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},ir={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"},csv:{ext:"csv",mimeType:"text/csv;charset=utf-8"}};function er(a){let e=String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0];return tr[e]||tr.en}function rr(a){return String(a||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function ci(a,e="current",t="markdown",r=new Date){let s=ir[t==="json"||t==="csv"?t:"markdown"],o=r.toISOString().slice(0,10),n=rr(a),c=rr(e);return`kraut-control-${n}-${c}-${o}.${s.ext}`}function di(a,e="markdown"){let t=a,r=t?.response??t??{},i=e==="json"||e==="csv"?e:"markdown",s=ir[i],o="";return i==="markdown"?o=String(r.content??r.markdown??""):i==="csv"?o=String(r.content??r.csv??""):o=`${JSON.stringify(r,null,2)}
`,{content:o,mimeType:s.mimeType,ext:s.ext}}function pi({content:a,mimeType:e,filename:t}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let r=new Blob([a],{type:e}),i=URL.createObjectURL(r);try{let s=document.createElement("a");s.href=i,s.download=t,s.rel="noopener",s.style.display="none",document.body?.appendChild?.(s),s.click(),s.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(i),1e3):URL.revokeObjectURL?.(i)}}async function Ot(a,{entityId:e,growboxName:t="Growbox",runSelection:r="current",format:i="markdown"}){if(!a||typeof a.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!e)throw new Error("Missing growbox status entity");let s=i==="json"||i==="csv"?i:"markdown",o=String(r||"current").trim(),n=o==="latest"||o==="all"||/^run-\d+$/i.test(o)?o:"current",c=await a.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:e},service_data:{run_selection:n,format:s,include_statistics:!0,include_timelapse:!1,save_to_file:!1},return_response:!0}),l=di(c,s),u=ci(t,n,s);return pi({content:l.content,mimeType:l.mimeType,filename:u}),{filename:u,bytes:l.content.length}}var be=class extends H{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=[J,Mt,lt,N`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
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
        font-size: var(--kc-card-title-size, 1rem);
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
        flex: 1 1 190px;
      }
      .dl-btn-group {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .dl-btn {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-subtle);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 7px 14px;
        min-height: 40px;
        font-family: inherit;
        font-size: var(--kc-font-s);
        font-weight: 600;
        cursor: pointer;
        transition: border-color 0.15s ease, color 0.15s ease;
      }
      .dl-btn:hover:not(:disabled) {
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .dl-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }
      .dl-status {
        margin-top: 8px;
        font-size: var(--kc-font-s);
        color: var(--secondary-text-color);
      }
    `]}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){let r=this._langKey;this._hass=t;let i=this._resolvedLang();i!==r&&(this._langKey=i),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let r={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox);let i=await this._hass.callWS(r);if(t!==this._hydrateSeq)return;i?.found&&i.status_entity_id?(this._resolvedEntity=i.status_entity_id,this._hydrateRetryAfterMs=0,!this._resolvedName&&i.growbox&&(this._resolvedName=i.growbox)):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}async _handleDownload(t){let r=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!r)return;let i=er(this._resolvedLang());this._busy=!0,this._statusText=i.busy,this._statusKind="";try{let s=await Ot(this._hass,{entityId:r,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:t}),o=i.done.replace("{filename}",s.filename);this._statusText="",this._statusKind="",X(o,{host:this,kind:"success"})}catch(s){let o=O(s);this._statusText=`${i.error} ${o}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(t){let i=t.target?.value;(i==="current"||i==="latest"||i==="all")&&(this._scope=i)}render(){let t=er(this._langKey),r=!!(this._config.entity||this._resolvedEntity),i=this._busy||!r;return p`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${t.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select kc-select"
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
        ${this._statusText&&this._statusKind==="is-error"?p`<div class="kc-alert is-error" role="alert">
              <span>${this._statusText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${()=>{this._statusText="",this._statusKind=""}}
              >
                ✕
              </button>
            </div>`:this._statusText?p`<div class="dl-status" role="status">${this._statusText}</div>`:f}
      </ha-card>
    `}};U("kraut-control-report-download-card",be);Q({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, CSV).",preview:!0});var ve=class extends H{constructor(){super();this._pinned=!1;this._outsideListening=!1;this._onDocPointerDown=t=>{(typeof t.composedPath=="function"?t.composedPath():[]).includes(this)||this._close()};this._onKeyDown=t=>{t.key==="Escape"&&this._open&&(t.stopPropagation(),this._close())};this.text="",this.label="",this.position="top",this._open=!1}static{this.styles=N`
    :host {
      display: inline-flex;
      align-items: center;
      position: relative;
      vertical-align: middle;
    }

    .kc-tip-btn {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 18px;
      height: 18px;
      padding: 0 4px;
      margin-left: 3px;
      border-radius: 999px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.42));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color, #666);
      font-family: inherit;
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      cursor: help;
      transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
    }

    .kc-tip-btn:hover,
    .kc-tip-btn[aria-expanded="true"] {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    }

    .kc-tip-btn:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }

    .kc-tip-bubble {
      position: absolute;
      left: 50%;
      z-index: 40;
      width: max-content;
      max-width: min(260px, 78vw);
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.34));
      background: var(--ha-card-background, var(--card-background-color, #1f242c));
      color: var(--primary-text-color);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
      font-size: max(12px, var(--ha-font-size-s, 0.78rem));
      font-weight: 400;
      line-height: 1.4;
      text-align: left;
      white-space: normal;
      overflow-wrap: anywhere;
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.14s ease, transform 0.14s ease;
    }

    .kc-tip-bubble.is-top {
      bottom: calc(100% + 7px);
      transform: translateX(-50%) translateY(4px);
    }

    .kc-tip-bubble.is-bottom {
      top: calc(100% + 7px);
      transform: translateX(-50%) translateY(-4px);
    }

    .kc-tip-bubble.is-open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translateX(-50%) translateY(0);
    }

    @media (prefers-reduced-motion: reduce) {
      .kc-tip-bubble,
      .kc-tip-btn {
        transition: none;
      }
    }
  `}static{this.properties={text:{type:String},label:{type:String},position:{type:String},_open:{state:!0}}}disconnectedCallback(){super.disconnectedCallback(),this._removeGlobalListeners()}_addGlobalListeners(){this._outsideListening||typeof document>"u"||(this._outsideListening=!0,document.addEventListener("pointerdown",this._onDocPointerDown,!0),document.addEventListener("keydown",this._onKeyDown,!0))}_removeGlobalListeners(){!this._outsideListening||typeof document>"u"||(this._outsideListening=!1,document.removeEventListener("pointerdown",this._onDocPointerDown,!0),document.removeEventListener("keydown",this._onKeyDown,!0))}_openTip(){this.text&&(this._open=!0,this._addGlobalListeners())}_close(){this._pinned=!1,this._open=!1,this._removeGlobalListeners()}_onMouseEnter(){this._openTip()}_onMouseLeave(){this._pinned||this._close()}_onFocus(){this._openTip()}_onBlur(){this._pinned||this._close()}_onToggleClick(t){t.stopPropagation(),this._pinned&&this._open?this._close():(this._pinned=!0,this._openTip())}render(){if(!this.text)return f;let t=this.position==="bottom"?"bottom":"top";return p`
      <button
        type="button"
        class="kc-tip-btn"
        aria-label=${this.label||"Info"}
        aria-expanded=${this._open?"true":"false"}
        aria-describedby=${this._open?"kc-tip-bubble":f}
        @mouseenter=${this._onMouseEnter}
        @mouseleave=${this._onMouseLeave}
        @focus=${this._onFocus}
        @blur=${this._onBlur}
        @click=${this._onToggleClick}
      >
        <slot>?</slot>
      </button>
      <span
        id="kc-tip-bubble"
        class="kc-tip-bubble is-${t} ${this._open?"is-open":""}"
        role="tooltip"
        aria-hidden=${this._open?"false":"true"}
      >
        ${this.text}
      </span>
    `}};U("kc-tooltip",ve);var ar={en:{headingFallback:"Controller status",resumeBtn:"Resume Autopilot",resumedToast:"Autopilot resumed",resumeError:"Could not resume Autopilot:",waiting:"Waiting for KrautControl status\u2026",unavailable:"Status unavailable",heldPrefix:"Manual hold:",pausedDevices:"{count} paused",states:{optimal:"Optimal",out_of_range:"Out of target",cooling_passive:"Cooling (passive exhaust)",cooling_active:"Cooling (active)",heating:"Heating",humidifying:"Humidifying",dehumidifying:"Dehumidifying",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Paused (door open)",paused_window_open:"Paused (room window open)",paused_maintenance:"Maintenance pause",inspection_light:"Inspection light active",manual_override:"Manual override hold",advisor_observing:"Advisor observing",standby:"Standby",fault_empty_tank:"Check appliance water tank",emergency_thermal_cutoff:"Emergency thermal light cutoff",emergency_leak_lockout:"Emergency water-leak lockout",unknown:"Unknown",unavailable:"Unavailable"},priorities:{P0:"P0 Safety: Emergency cutoffs (over-temperature, water leak, flowering dark guard) \u2014 highest priority.",P1:"P1 Mold Guard: Botrytis dew-point & high-RH ceiling protection.",P2:"P2 Climate: Active temperature, humidity, and Leaf-VPD regulation.",P3:"P3 Optimization: Passive exhaust, baseline airflow, and CO2 enrichment.",P4:"P4 Convenience: Quiet hours and comfort limits."}},de:{headingFallback:"Regler-Status",resumeBtn:"Autopilot fortsetzen",resumedToast:"Autopilot fortgesetzt",resumeError:"Autopilot konnte nicht fortgesetzt werden:",waiting:"Warte auf KrautControl-Status\u2026",unavailable:"Status nicht verf\xFCgbar",heldPrefix:"Manuelle Haltezeit:",pausedDevices:"{count} pausiert",states:{optimal:"Optimal",out_of_range:"Au\xDFerhalb Zielband",cooling_passive:"K\xFChlung (Passive Abluft)",cooling_active:"K\xFChlung (Aktiv)",heating:"Heizen",humidifying:"Befeuchten",dehumidifying:"Entfeuchten",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Pausiert (Zeltt\xFCr offen)",paused_window_open:"Pausiert (Raumfenster offen)",paused_maintenance:"Wartungspause",inspection_light:"Inspektionslicht aktiv",manual_override:"Manuelle \xDCbersteuerung",advisor_observing:"Advisor beobachtet",standby:"Standby",fault_empty_tank:"Wassertank pr\xFCfen",emergency_thermal_cutoff:"Thermische Licht-Notabschaltung",emergency_leak_lockout:"Not-Aus Wasserleck",unknown:"Unbekannt",unavailable:"Nicht verf\xFCgbar"},priorities:{P0:"P0 Sicherheit: Notabschaltungen (\xDCbertemperatur, Wasserleck, Bl\xFCte-Nachtschutz) \u2014 h\xF6chste Priorit\xE4t.",P1:"P1 Schimmelschutz: Schutz vor Kondensation, Taupunkt-Unterschreitung und Schimmel-Feuchtegrenze.",P2:"P2 Klima: Aktive Temperatur-, Luftfeuchte- und Blatt-VPD-Regelung.",P3:"P3 Optimierung: Passive Abluft, Grundumluft und CO2-Anreicherung.",P4:"P4 Komfort: Nachtruhe und Komfort-Begrenzungen."}}},hi=new Set(["paused_maintenance","paused_door_open","paused_window_open","manual_override","inspection_light"]);function ui(a){switch(a){case"optimal":return{tone:"green",icon:"mdi:check-circle-outline"};case"cooling_passive":return{tone:"blue",icon:"mdi:fan"};case"cooling_active":return{tone:"blue",icon:"mdi:snowflake"};case"heating":return{tone:"blue",icon:"mdi:fire"};case"humidifying":return{tone:"blue",icon:"mdi:water-plus"};case"dehumidifying":return{tone:"blue",icon:"mdi:water-minus"};case"pre_dark_purge":return{tone:"blue",icon:"mdi:weather-sunset-down"};case"out_of_range":return{tone:"amber",icon:"mdi:alert-outline"};case"paused_door_open":return{tone:"amber",icon:"mdi:door-open"};case"paused_window_open":return{tone:"amber",icon:"mdi:window-open-variant"};case"paused_maintenance":return{tone:"amber",icon:"mdi:pause-circle-outline"};case"inspection_light":return{tone:"amber",icon:"mdi:flashlight"};case"manual_override":return{tone:"orange",icon:"mdi:hand-back-left-outline"};case"emergency_leak_lockout":return{tone:"red",icon:"mdi:water-alert"};case"emergency_thermal_cutoff":return{tone:"red",icon:"mdi:thermometer-alert"};case"fault_empty_tank":return{tone:"red",icon:"mdi:cup-off-outline"};case"advisor_observing":return{tone:"cyan",icon:"mdi:eye-outline"};default:return{tone:"grey",icon:"mdi:power-standby"}}}function gi(a){if(typeof a!="string"||!a.trim())return null;let e=/^P([0-4])/i.exec(a.trim());return e?`P${e[1]}`:null}function fi(a,e){if(!e||!a)return!1;if(hi.has(a.state))return!0;let t=a.attributes??{};if(t.maintenance_pause_active===!0||t.inspection_light_active===!0||t.manual_override_active===!0)return!0;let r=Number(t.excluded_actuators_count??0);return Number.isFinite(r)&&r>0}function sr(a){return String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0]==="de"?"de":"en"}var xe=class extends H{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._resolvedEntity=null,this._busy=!1,this._error=null,this._stateSig=""}static{this.styles=[J,lt,N`
      ha-card {
        position: relative;
        overflow: visible;
        padding: 12px 14px 12px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
        border-left: 4px solid var(--kc-status-accent, var(--kc-divider));
      }

      ha-card.tone-green {
        --kc-status-accent: var(--success-color, #4caf50);
      }
      ha-card.tone-blue {
        --kc-status-accent: var(--info-color, #2196f3);
      }
      ha-card.tone-amber {
        --kc-status-accent: var(--warning-color, #ff9800);
      }
      ha-card.tone-orange {
        --kc-status-accent: #fb8c00;
      }
      ha-card.tone-red {
        --kc-status-accent: var(--error-color, #e53935);
      }
      ha-card.tone-cyan {
        --kc-status-accent: #00acc1;
      }
      ha-card.tone-grey {
        --kc-status-accent: var(--disabled-text-color, #9e9e9e);
      }

      .st-main {
        display: flex;
        align-items: flex-start;
        gap: 12px;
      }

      .st-icon-wrap {
        flex: 0 0 38px;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--kc-status-accent);
        background: color-mix(in srgb, var(--kc-status-accent) 14%, transparent);
        --mdc-icon-size: 22px;
        cursor: pointer;
        border: none;
        padding: 0;
      }

      .st-body {
        flex: 1 1 auto;
        min-width: 0;
        cursor: pointer;
      }

      .st-top-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }

      .st-state-title {
        font-size: var(--kc-font-l, 1rem);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
        color: var(--primary-text-color);
        word-break: break-word;
      }

      .st-meta-badges {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }

      .st-prio {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 700;
        line-height: 1.25;
        letter-spacing: 0.02em;
      }
      .st-prio.prio-p0 {
        background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
        color: var(--error-color, #e53935);
      }
      .st-prio.prio-p1 {
        background: color-mix(in srgb, #f4511e 18%, transparent);
        color: #f4511e;
      }
      .st-prio.prio-p2 {
        background: color-mix(in srgb, var(--warning-color, #ff9800) 18%, transparent);
        color: color-mix(in srgb, var(--warning-color, #e65100) 75%, var(--primary-text-color));
      }
      .st-prio.prio-p3 {
        background: color-mix(in srgb, #26a69a 18%, transparent);
        color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
      }
      .st-prio.prio-p4 {
        background: color-mix(in srgb, #5c6bc0 18%, transparent);
        color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
      }

      .st-paused-chip {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: color-mix(in srgb, var(--warning-color, #ff9800) 16%, transparent);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
        color: var(--primary-text-color);
      }

      .st-reason {
        margin-top: 3px;
        font-size: var(--kc-font-m, 0.875rem);
        line-height: var(--kc-lh-normal);
        color: var(--secondary-text-color);
        white-space: normal;
        overflow-wrap: anywhere;
      }

      .st-actions {
        margin-top: 10px;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .st-resume-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 36px;
        padding: 6px 14px;
        border-radius: var(--kc-radius-pill);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 60%, transparent);
        background: color-mix(in srgb, var(--warning-color, #ff9800) 16%, transparent);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
        font-weight: 600;
        cursor: pointer;
        --mdc-icon-size: 18px;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      .st-resume-btn:hover:not(:disabled) {
        background: color-mix(in srgb, var(--warning-color, #ff9800) 26%, transparent);
        border-color: var(--warning-color, #ff9800);
      }

      .st-resume-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }

      .st-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
    `]}static{this.properties={_config:{state:!0},_resolvedEntity:{state:!0},_busy:{state:!0},_error:{state:!0},_stateSig:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-status-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,this._error=null,this._syncStateSignature(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){this._hass=t,this._syncStateSignature(),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_entityId(){return this._config.entity||this._resolvedEntity||null}_syncStateSignature(){let t=this._resolvedLang(),r=this._entityId(),i=r&&this._hass?.states?this._hass.states[r]:void 0,s=i?.attributes??{},o=[t,r||"",i?.state??"",String(s.status_reason??""),String(s.active_priority??""),String(s.advisor_recommendation??""),String(s.excluded_actuators_count??""),String(s.maintenance_pause_active??""),String(s.inspection_light_active??""),String(s.manual_override_active??""),Array.isArray(s.manual_override_names)?s.manual_override_names.join(","):""].join("|");o!==this._stateSig&&(this._stateSig=o)}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let r={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox);let i=await this._hass.callWS(r);if(t!==this._hydrateSeq)return;i?.found&&i.status_entity_id?(this._resolvedEntity=i.status_entity_id,this._hydrateRetryAfterMs=0,this._syncStateSignature()):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}_openMoreInfo(){let t=this._entityId();t&&this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}_onBodyKeyDown(t){(t.key==="Enter"||t.key===" ")&&(t.preventDefault(),this._openMoreInfo())}async _onResumeClick(t){t.stopPropagation();let r=this._config.resume_entity;if(!this._hass||!r||this._busy)return;let i=ar[sr(this._resolvedLang())];this._busy=!0,this._error=null;try{typeof this._hass.callService=="function"?await this._hass.callService("button","press",{entity_id:r}):typeof this._hass.callWS=="function"&&await this._hass.callWS({type:"call_service",domain:"button",service:"press",service_data:{entity_id:r}}),X(i.resumedToast,{host:this,kind:"success"})}catch(s){this._error=`${i.resumeError} ${O(s)}`}finally{this._busy=!1}}_formatStateTitle(t,r){if(typeof this._hass?.formatEntityState=="function")try{let i=this._hass.formatEntityState(t);if(i&&i!==t.state)return i}catch{}return r.states[t.state]||t.state}_buildSubtitle(t,r){let i=t.attributes??{},s=t.state;if(s==="advisor_observing"){let c=String(i.advisor_recommendation??"").trim();if(c)return c}let o=Array.isArray(i.manual_override_names)?i.manual_override_names.map(c=>String(c)).filter(Boolean):[];if(s==="manual_override"&&o.length>0)return`${r.heldPrefix} ${o.join(", ")}`;let n=String(i.status_reason??"").trim();return n||(s==="unavailable"||s==="unknown"?r.unavailable:"")}render(){let t=ar[sr(this._resolvedLang())],r=this._entityId(),i=r&&this._hass?.states?this._hass.states[r]:void 0;if(!i)return p`
        <ha-card class="tone-grey">
          <div class="st-hint">${t.waiting}</div>
        </ha-card>
      `;let s=i.attributes??{},o=ui(i.state),n=this._formatStateTitle(i,t),c=this._buildSubtitle(i,t),l=gi(s.active_priority),u=l&&t.priorities[l]||"",d=Number(s.excluded_actuators_count??0),h=Array.isArray(s.excluded_actuator_names)?s.excluded_actuator_names.map(m=>String(m)).filter(Boolean):[],g=fi(i,this._config.resume_entity);return p`
      <ha-card class="tone-${o.tone}">
        <div class="st-main">
          <button
            type="button"
            class="st-icon-wrap"
            aria-label=${this._config.name||t.headingFallback}
            @click=${this._openMoreInfo}
          >
            <ha-icon icon=${o.icon}></ha-icon>
          </button>

          <div
            class="st-body"
            role="button"
            tabindex="0"
            @click=${this._openMoreInfo}
            @keydown=${this._onBodyKeyDown}
          >
            <div class="st-top-row">
              <span class="st-state-title">${n}</span>
              <span class="st-meta-badges">
                ${Number.isFinite(d)&&d>0?p`
                      <span
                        class="st-paused-chip"
                        title=${h.join(", ")}
                      >
                        ${t.pausedDevices.replace("{count}",String(d))}
                      </span>
                    `:f}
                ${l?p`
                      <span class="st-prio prio-${l.toLowerCase()}">
                        ${l}
                        ${u?p`<kc-tooltip
                              label=${l}
                              text=${u}
                            ></kc-tooltip>`:f}
                      </span>
                    `:f}
              </span>
            </div>

            ${c?p`<div class="st-reason">${c}</div>`:f}
          </div>
        </div>

        ${g?p`
              <div class="st-actions">
                <button
                  type="button"
                  class="st-resume-btn"
                  data-action="resume-autopilot"
                  ?disabled=${this._busy}
                  @click=${this._onResumeClick}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                  ${t.resumeBtn}
                </button>
              </div>
            `:f}

        ${this._error?p`
              <div class="kc-alert is-error" role="alert">
                <span>${this._error}</span>
                <button
                  type="button"
                  class="kc-alert-dismiss"
                  aria-label="Dismiss"
                  @click=${()=>{this._error=null}}
                >
                  ✕
                </button>
              </div>
            `:f}
      </ha-card>
    `}};U("kraut-control-status-card",xe);Q({type:"kraut-control-status-card",name:"KrautControl Controller Status",description:"Multi-line growbox controller status card with semantic accent bar, P0\u2013P4 priority context, and direct Resume Autopilot action.",preview:!0});var mi=6e4;function _i(a,e){let t=e.trim();if(!t)return a||"/";if(t.startsWith("/"))return t;let i=(a||"").replace(/\/+$/,"").split("/").filter(Boolean);return i.length>=2?`/${i.slice(0,-1).join("/")}/${t}`:i.length===1?`/${i[0]}/${t}`:`/${t}`}function bi(a){let e=a.labels??{},t=Math.max(1,Number(a.run_day??1)),r=Math.max(0,Number(a.snapshot_count??0)),i=Math.max(0,Number(a.journal_count??0)),s=[(e.day_count??"Day {count}").replace("{count}",String(t))];if(a.has_camera||r>0){let n=r===1?e.photo_singular??"{count} photo":e.photo_plural??"{count} photos";s.push(n.replace("{count}",String(r)))}let o=i===1?e.note_singular??"{count} note":e.note_plural??"{count} notes";return s.push(o.replace("{count}",String(i))),s.join(" \xB7 ")}function vi(a){let e=a.labels??{},t=Math.max(0,Number(a.devices_total??0)),r=Math.max(0,Number(a.devices_active??0)),i=Math.max(0,Number(a.devices_paused??0));if(t===0)return e.no_devices??"Offsets & tuning";let s=(e.active_count??"{count} active").replace("{count}",String(r)),o=(e.paused_count??"{count} paused").replace("{count}",String(i));return`${s} \xB7 ${o}`}var ye=class extends H{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[J,mt,lt,N`
      ha-card {
        overflow: hidden;
        padding: 4px 0;
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
      }

      .nav-list {
        display: flex;
        flex-direction: column;
      }

      .nav-row {
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        min-height: 56px;
        padding: 10px 14px;
        margin: 0;
        border: none;
        border-bottom: 1px solid var(--kc-divider);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition: background-color 0.14s ease;
      }

      .nav-row:last-child {
        border-bottom: none;
      }

      .nav-row:hover {
        background: var(--kc-surface-hover);
      }

      .nav-row:focus-visible {
        outline: none;
        box-shadow: inset var(--kc-focus-ring);
      }

      .nav-icon-wrap {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: color-mix(
          in srgb,
          var(--primary-color, #03a9f4) 14%,
          transparent
        );
        color: var(--primary-color, #03a9f4);
      }

      .nav-icon-wrap.is-journal {
        background: color-mix(in srgb, #26a69a 16%, transparent);
        color: #26a69a;
      }

      .nav-icon-wrap.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #ff9800);
      }

      .nav-icon-wrap.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 18%,
          transparent
        );
        color: var(--error-color, #e53935);
      }

      .nav-icon-wrap ha-icon {
        --mdc-icon-size: 20px;
      }

      .nav-text {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .nav-title {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: 1.25;
        color: var(--primary-text-color);
      }

      .nav-sub {
        font-size: var(--kc-font-s);
        line-height: 1.3;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }

      .nav-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      .nav-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
      }

      .nav-badge.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #f57c00);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
      }

      .nav-badge.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 16%,
          transparent
        );
        color: var(--error-color, #e53935);
        border: 1px solid
          color-mix(in srgb, var(--error-color, #e53935) 45%, transparent);
      }

      .nav-chevron {
        --mdc-icon-size: 20px;
        color: var(--secondary-text-color);
        opacity: 0.72;
      }

      .nav-empty {
        padding: 12px 14px;
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }

      .nav-err-wrap {
        padding: 10px 14px;
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-nav-card",journal_path:"growbox-journal",devices_path:"growbox-devices"}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){let t=setInterval(()=>{typeof document<"u"&&document.visibilityState==="hidden"||(this._lastFetchKey="",this._maybeRefresh())},mi);typeof t=="object"&&t!==null&&"unref"in t&&t.unref?.(),this._timerId=t}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._hass?.states,o=this._data?.status_entity_id||i,n=this._data?.run_day_entity_id||"",c=this._data?.phase_entity_id||"",l=o&&s?s[o]:void 0,u=l?`${l.state}|${String(l.attributes?.excluded_actuators_count??"")}|${String(l.attributes?.manual_override_active??"")}|${l.last_updated??""}`:"",d=n&&s?s[n]?.state??"":"",h=c&&s?s[c]?.state??"":"",g=(this._data?.actuator_entity_ids??[]).map(m=>s?s[m]?.state??"":"").join(",");return`${t}|${r}|${i}|${u}|${d}|${h}|${g}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/nav_summary",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let s=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=s,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=O(i),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_navigate(t){if(!t||typeof window>"u")return;let r=_i(window.location?.pathname??"",t);window.history&&typeof window.history.pushState=="function"&&window.history.pushState(null,"",r),window.dispatchEvent(new CustomEvent("location-changed",{detail:{replace:!1}}))}render(){if(this._error)return p`
        <ha-card>
          <div class="nav-err-wrap">
            <div class="kc-alert is-error" role="alert">
              <span class="kc-alert-msg">${this._error}</span>
            </div>
          </div>
        </ha-card>
      `;if(this._data&&!this._data.found)return p`
        <ha-card>
          <div class="nav-empty">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,r=this._config.journal_path,i=this._config.devices_path,s=this._config.show_devices!==!1&&!!i,o=Number(t?.devices_paused??0),n=Number(t?.devices_fault??0),c=t?bi(t):this._lbl("loading","Loading\u2026"),l=t?vi(t):this._lbl("loading","Loading\u2026"),u=n>0?"is-danger":o>0?"is-warn":"";return p`
      <ha-card>
        <div class="nav-list">
          ${r?p`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="journal"
                  @click=${()=>this._navigate(r)}
                >
                  <span class="nav-icon-wrap is-journal" aria-hidden="true">
                    <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("journal_title","Journal & History")}
                    </span>
                    <span class="nav-sub">${c}</span>
                  </span>
                  <span class="nav-right" aria-hidden="true">
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                    ></ha-icon>
                  </span>
                </button>
              `:f}
          ${s?p`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="devices"
                  @click=${()=>this._navigate(i)}
                >
                  <span
                    class="nav-icon-wrap ${u}"
                    aria-hidden="true"
                  >
                    <ha-icon icon="mdi:devices"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("devices_title","Devices & Control")}
                    </span>
                    <span class="nav-sub">${l}</span>
                  </span>
                  <span class="nav-right">
                    ${n>0?p`
                          <span class="nav-badge is-danger">
                            ${this._lbl("fault_badge","{count} fault").replace("{count}",String(n))}
                          </span>
                        `:o>0?p`
                            <span class="nav-badge is-warn">
                              ${this._lbl("paused_badge","{count} paused").replace("{count}",String(o))}
                            </span>
                          `:f}
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                      aria-hidden="true"
                    ></ha-icon>
                  </span>
                </button>
              `:f}
        </div>
      </ha-card>
    `}};U("kraut-control-nav-card",ye);Q({type:"kraut-control-nav-card",name:"KrautControl Subview Navigation",description:"Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, and pause counters.",preview:!0});var or=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],nr=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],lr={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function xi(a,e,t=1600){if(!Number.isFinite(a)||!Number.isFinite(e)||a<=0||e<=0)return{width:0,height:0};let r=Math.max(1,Math.round(t)),i=Math.max(a,e);if(i<=r)return{width:Math.round(a),height:Math.round(e)};let s=r/i;return{width:Math.max(1,Math.round(a*s)),height:Math.max(1,Math.round(e*s))}}function yi(a){let e=[];for(let r=0;r<a.length;r+=32768)e.push(String.fromCharCode(...a.subarray(r,r+32768)));return btoa(e.join(""))}async function wi(a){if(typeof FileReader<"u")return await new Promise((r,i)=>{let s=new FileReader;s.onload=()=>{typeof s.result=="string"?r(s.result):i(new Error("Could not read image file."))},s.onerror=()=>i(new Error("Could not read image file.")),s.readAsDataURL(a)});let e=await a.arrayBuffer();return`data:${a.type||"image/jpeg"};base64,${yi(new Uint8Array(e))}`}function cr(a){let e=/^data:([^;]*);base64,(.*)$/i.exec(a);return e?{mimeType:(e[1]||"image/jpeg").toLowerCase(),base64:e[2]}:{mimeType:"image/jpeg",base64:""}}function $i(a){return new Promise((e,t)=>{let r=new Image;r.onload=()=>e(r),r.onerror=()=>t(new Error("Failed to decode image.")),r.src=a})}async function dr(a,e=1600,t=.84){if(!a||a.size<=0)throw new Error("Image file is empty.");if(a.type&&!a.type.toLowerCase().startsWith("image/"))throw new Error(`Unsupported file type (${a.type}).`);let r=await wi(a),i=cr(r);if(!i.base64)throw new Error("Image file could not be encoded.");if(typeof document<"u"&&typeof Image<"u")try{let s=await $i(r),o=s.naturalWidth||s.width,n=s.naturalHeight||s.height,c=xi(o,n,e);if(c.width>0&&c.height>0){let l=document.createElement("canvas");l.width=c.width,l.height=c.height;let u=l.getContext?.("2d");if(u){u.drawImage(s,0,0,c.width,c.height);let d=l.toDataURL("image/jpeg",t),h=cr(d);if(h.base64&&h.mimeType==="image/jpeg")return{base64:h.base64,previewUrl:d,mimeType:"image/jpeg"}}}}catch{}if(a.size>2097152)throw new Error("Image exceeds the 2 MB upload limit.");return{base64:i.base64,previewUrl:r,mimeType:i.mimeType}}function Zt(a){return .61094*Math.exp(17.625*a/(a+243.04))}function _(a,e=".",t=null){let r=Number(a);if(!Number.isFinite(r))return String(a??"");let i;if(t!==null)i=r.toFixed(t);else{let s=Math.round(r*10)/10;i=Number.isInteger(s)?String(s):s.toFixed(1)}return e&&e!=="."?i.replace(".",e):i}function we(a,e){return Zt(a)*(e/100)*2166.74/(a+273.15)}function ki(a,e,t){let i=we(a,e)*(t+273.15)/2166.74,s=Zt(t);return Math.min(100,Math.max(1,i/s*100))}function Si(a,e,t){if(a<=0||a<=e)return{tapL:t,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let r=Math.min(1,Math.max(0,e/a)),i=t*r,s=Math.max(0,t-i),o=Math.round(r*100);return{tapL:i,roL:s,tapPct:o,roPct:100-o,noRoNeeded:!1}}function At(a,e,t){let r=Math.min(100,Math.max(.1,e)),i=a+t,s=Zt(a)*(r/100),o=Math.max(0,Zt(i)-s),n=Math.log(r/100)+17.625*a/(243.04+a),c=243.04*n/(17.625-n),l=i-c;return{leafTempC:i,leafVpd:o,dewPointC:c,spreadC:l}}function G(a,e,t){return!Array.isArray(e)||e.length<2||!Number.isFinite(a)?"badge-soft":a>=e[0]&&a<=e[1]?"badge-ok":a>=e[0]-t&&a<=e[1]+t?"badge-warn":"badge-danger"}function pr(a,e,t,r,i,s,o){if(!o||!Array.isArray(e)||e.length<2||!Number.isFinite(a))return null;let n=`${_(e[0],s,r)}\u2013${_(e[1],s,r)} ${t}`.trim();return a<e[0]?{text:i.calc_tent_low.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:a>e[1]?{text:i.calc_tent_high.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:{text:i.calc_tent_in.replace("{tent}",o).replace("{band}",n),cls:"badge-ok"}}function Li(a,e){return a<12?{cls:"badge-info",text:e.dli_bands.low}:a<=18?{cls:"badge-info",text:e.dli_bands.seedling}:a<=40?{cls:"badge-ok",text:e.dli_bands.veg}:a<=50?{cls:"badge-ok",text:e.dli_bands.flower}:{cls:"badge-warn",text:e.dli_bands.high}}function Ci(a,e){return a<.4?{cls:"badge-danger",text:e.vpd_bands.low}:a<=.8?{cls:"badge-info",text:e.vpd_bands.seedling}:a<=1.2?{cls:"badge-ok",text:e.vpd_bands.veg}:a<=1.6?{cls:"badge-ok",text:e.vpd_bands.flower}:{cls:"badge-warn",text:e.vpd_bands.high}}function Mi(a,e){return a>=3?{cls:"badge-ok",text:e.mold_safe}:a>=2?{cls:"badge-warn",text:e.mold_watch}:{cls:"badge-danger",text:e.mold_risk}}function Ti(a,e){return a>=75?{text:e.calc_night_risk,cls:"badge-danger"}:a>=62?{text:e.calc_night_watch,cls:"badge-warn"}:{text:e.calc_night_safe,cls:"badge-ok"}}function Ai(a,e){return a>=1?{text:e.calc_intake_dry,cls:"badge-ok"}:a>.2?{text:e.calc_intake_marginal,cls:"badge-warn"}:{text:e.calc_intake_wet,cls:"badge-danger"}}function hr(a,e,t){let r=e.ui,i=e.decimal_sep||".",s=e.number_locale||"en-US",o=a.dliMode==="dli_to_ppfd",n=o?a.targetDli:a.ppfd*a.hours*3600/1e6,c=o?Math.round(a.targetDli*1e6/(a.hours*3600)):a.ppfd,l=Math.round(c/.0185),u=At(a.airTemp,a.rh,a.leafOffset),d=ki(a.airTemp,a.rh,a.nightTemp),h=we(a.airTemp,a.rh),g=we(a.roomTemp,a.roomRh),m=h-g,v=Si(a.tapEc,a.baseEc,a.mixLiters),w=v.noRoNeeded?r.calc_ro_none:r.calc_ro_ratio.replace("{tap}",String(v.tapPct)).replace("{ro}",String(v.roPct)).replace("{ec}",_(a.baseEc,i,2));return{sep:i,numLocale:s,isRev:o,dli:n,effPpfd:c,luxEst:l,luxStr:l.toLocaleString(s),dliState:Li(n,r),dliTentBadge:pr(n,t?.targets?.dli,"mol/m\xB2/d",0,r,i,t?.name),metrics:u,vpdState:Ci(u.leafVpd,r),moldState:Mi(u.spreadC,r),vpdTentBadge:pr(u.leafVpd,t?.targets?.vpd_kpa,"kPa",2,r,i,t?.name),nightRh:d,tentAh:h,roomAh:g,deltaAh:m,nightState:Ti(d,r),intakeState:Ai(m,r),ppm500:Math.round(a.ecVal*500),ppm640:Math.round(a.ecVal*640),ppm700:Math.round(a.ecVal*700),mix:v,mixNote:w}}function S(a){return String(a??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function it(a,e){if(!e||!a?.states)return null;let t=a.states[e];if(!t||t.state==="unavailable"||t.state==="unknown")return null;let r=Number(t.state);return Number.isFinite(r)?r:null}function ur(a,e){if(!e||!a?.states)return null;let t=a.states[e];return!t||t.state==="unavailable"||t.state==="unknown"?null:t.state==="on"}function gr(a,e){if(!a)return null;let t=a.entities||{},r=a.snapshot||{},i=it(e,t.temp)??(Number.isFinite(r.air_temp_c)?Number(r.air_temp_c):null),s=it(e,t.rh)??(Number.isFinite(r.rh_pct)?Number(r.rh_pct):null),o=it(e,t.vpd),n=it(e,t.dp_spread),c=ur(e,t.condensation_risk),l=it(e,t.dli),u=it(e,t.ppfd)??(Number.isFinite(r.ppfd)?Number(r.ppfd):null),d=ur(e,t.drying_eq),h=it(e,t.room_temp)??(Number.isFinite(r.room_temp_c)?Number(r.room_temp_c):null),g=it(e,t.room_rh)??(Number.isFinite(r.room_rh_pct)?Number(r.room_rh_pct):null),v=(t.status&&e?.states?e.states[t.status]:void 0)?.attributes?.is_lights_on,w=typeof v=="boolean"?v:typeof a.is_lights_on=="boolean"?a.is_lights_on:!0,k=w?Number.isFinite(a.day_leaf_offset_c)?Number(a.day_leaf_offset_c):-1.5:Number.isFinite(a.night_leaf_offset_c)?Number(a.night_leaf_offset_c):0,E=Number.isFinite(r.leaf_offset_c)?Number(r.leaf_offset_c):k,T=n!==null?n:i!==null&&s!==null&&s>0?At(i,s,E).spreadC:null,C=(Array.isArray(t.zones)?t.zones:[]).map(L=>({name:L.name,substrate:L.substrate,vwc:it(e,L.vwc),ec:it(e,L.ec),ph:it(e,L.ph),waterTemp:it(e,L.water_temp)})),D=(Array.isArray(t.jars)?t.jars:[]).map(L=>({name:L.name,rh:it(e,L.rh),burpThreshold:L.burp_threshold??64}));return{temp:i,rh:s,vpd:o,dpSpread:T,condRisk:c,dli:l,ppfd:u,dryingEq:d,roomTemp:h,roomRh:g,isLightsOn:w,leafOffset:E,hoursOn:a.targets?.hours_on??r.hours_on??null,zones:C,jars:D,tentName:a.name}}function Yt(a){return p`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${a.label}</span>
        <span class="badge ${a.cls}">${a.valStr}</span>
      </div>
      ${a.targetStr?p`<div class="hint">${a.targetStr}</div>`:f}
    </div>
  `}function Ri(a,e){return!Array.isArray(e)||e.length<2||!Number.isFinite(a)?"badge-soft":a>e[1]+5?"badge-danger":a>e[1]?"badge-warn":a>=e[0]?"badge-ok":"badge-soft"}function fr(a,e,t,r){if(!a||!e)return f;let i=a.targets||{},s=e.isLightsOn===!1&&i.night_temp_c?i.night_temp_c:i.day_temp_c,o=[];if(e.temp!==null){let l=s?`${t.live_target_prefix}: ${_(s[0],r,1)}\u2013${_(s[1],r,1)} \xB0C`:"";o.push({label:t.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,r,1)} \xB0C`,targetStr:l,cls:G(e.temp,s,1.5)})}if(e.rh!==null){let l=i.rh_pct,u=Number.isFinite(i.max_rh_pct)&&e.rh>Number(i.max_rh_pct)?"badge-danger":G(e.rh,l,5),d=l?`${t.live_target_prefix}: ${_(l[0],r,0)}\u2013${_(l[1],r,0)}%`:"";o.push({label:t.col_rh,valStr:`${_(e.rh,r,0)}%`,targetStr:d,cls:u})}if(e.vpd!==null){let l=i.vpd_kpa,u=l?`${t.live_target_prefix}: ${_(l[0],r,2)}\u2013${_(l[1],r,2)} kPa`:"";o.push({label:t.col_vpd,valStr:`${_(e.vpd,r,2)} kPa`,targetStr:u,cls:G(e.vpd,l,.2)})}if(e.dpSpread!==null){let l=i.dp_spread_c??2.5,u=e.dpSpread>=l?"badge-ok":e.dpSpread>=l-.8?"badge-warn":"badge-danger";o.push({label:t.calc_dp_spread,valStr:`${_(e.dpSpread,r,1)} \xB0C`,targetStr:`${t.live_target_prefix}: \u2265 ${_(l,r,1)} \xB0C`,cls:u})}if(e.dli!==null){let l=i.dli,u=l?`${t.live_target_prefix}: ${_(l[0],r,0)}\u2013${_(l[1],r,0)}`:"";o.push({label:t.col_dli,valStr:`${_(e.dli,r,1)} mol/m\xB2/d`,targetStr:u,cls:Ri(e.dli,l)})}if(e.ppfd!==null){let l=i.ppfd,u=l?`${t.live_target_prefix}: ${l[0]}\u2013${l[1]}`:"";o.push({label:t.col_ppfd,valStr:`${Math.round(e.ppfd)} \xB5mol`,targetStr:u,cls:G(e.ppfd,l,100)})}let n=[];for(let l of e.zones){if(l.vwc!==null&&n.push({label:`${l.name} \xB7 VWC`,valStr:`${_(l.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),l.ph!==null){let u=l.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];n.push({label:`${l.name} \xB7 pH`,valStr:_(l.ph,r,2),targetStr:`${t.live_target_prefix}: ${_(u[0],r,1)}\u2013${_(u[1],r,1)}`,cls:G(l.ph,u,.3)})}l.ec!==null&&n.push({label:`${l.name} \xB7 EC`,valStr:`${_(l.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"}),l.waterTemp!==null&&n.push({label:`${l.name} \xB7 H\u2082O`,valStr:`${_(l.waterTemp,r,1)} \xB0C`,targetStr:`${t.live_target_prefix}: 18\u201322 \xB0C`,cls:G(l.waterTemp,[18,22],2)})}let c=[];a.phase==="drying"&&e.dryingEq!==null&&c.push({label:"60/60",valStr:e.dryingEq?t.live_eq_ready:t.live_eq_pending,targetStr:"",cls:e.dryingEq?"badge-ok":"badge-soft"});for(let l of e.jars)if(l.rh!==null){let u=l.rh>=l.burpThreshold?"badge-danger":G(l.rh,[58,62],2),d=l.rh>=l.burpThreshold?t.live_burp_due:t.live_jar_ok;c.push({label:l.name,valStr:`${_(l.rh,r,1)}%`,targetStr:d,cls:u})}return!o.length&&!n.length&&!c.length?f:p`
    <div class="live-box">
      <div class="panel-title" style="margin-bottom: 8px;">
        ⚡ ${t.live_now_title.replace("{tent}",a.name)}
      </div>
      ${o.length?p`<div class="live-grid">${o.map(Yt)}</div>`:f}
      ${n.length?p`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_substrate_title}
            </div>
            <div class="live-grid">${n.map(Yt)}</div>
          `:f}
      ${c.length?p`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_postharvest_title}
            </div>
            <div class="live-grid">${c.map(Yt)}</div>
          `:f}
    </div>
  `}function mr(a,e,t,r,i){if(!a||!e)return f;let s=lr[t]||"light_heat",o=a.targets||{},n=e.isLightsOn===!1&&o.night_temp_c?o.night_temp_c:o.day_temp_c,c=[];if(s==="light_heat")e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,i,1)} \xB0C`,targetStr:"",cls:G(e.temp,n,1.5)}),e.vpd!==null&&c.push({label:r.col_vpd,valStr:`${_(e.vpd,i,2)} kPa`,targetStr:"",cls:G(e.vpd,o.vpd_kpa,.2)}),e.ppfd!==null?c.push({label:r.col_ppfd,valStr:`${Math.round(e.ppfd)} \xB5mol`,targetStr:"",cls:G(e.ppfd,o.ppfd,100)}):e.dli!==null&&c.push({label:r.col_dli,valStr:`${_(e.dli,i,1)} mol/m\xB2/d`,targetStr:"",cls:G(e.dli,o.dli,5)});else if(s==="nutrients_vpd"){e.vpd!==null&&c.push({label:r.col_vpd,valStr:`${_(e.vpd,i,2)} kPa`,targetStr:"",cls:G(e.vpd,o.vpd_kpa,.2)});for(let l of e.zones){if(l.ph!==null){let u=l.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];c.push({label:`${l.name} \xB7 pH`,valStr:_(l.ph,i,2),targetStr:"",cls:G(l.ph,u,.3)})}l.ec!==null&&c.push({label:`${l.name} \xB7 EC`,valStr:`${_(l.ec,i,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(s==="mold"){if(e.rh!==null){let l=Number.isFinite(o.max_rh_pct)&&e.rh>Number(o.max_rh_pct)?"badge-danger":G(e.rh,o.rh_pct,5);c.push({label:r.col_rh,valStr:`${_(e.rh,i,0)}%`,targetStr:"",cls:l})}if(e.dpSpread!==null){let l=o.dp_spread_c??2.5;c.push({label:r.calc_dp_spread,valStr:`${_(e.dpSpread,i,1)} \xB0C`,targetStr:"",cls:e.dpSpread>=l?"badge-ok":"badge-danger"})}e.condRisk!==null&&c.push({label:"Dew / Mold",valStr:e.condRisk?r.condensation_on:r.condensation_off,targetStr:"",cls:e.condRisk?"badge-danger":"badge-ok"})}else if(s==="roots"){for(let l of e.zones)l.vwc!==null&&c.push({label:`${l.name} \xB7 VWC`,valStr:`${_(l.vwc,i,1)}%`,targetStr:"",cls:"badge-soft"}),l.waterTemp!==null&&c.push({label:`${l.name} \xB7 H\u2082O`,valStr:`${_(l.waterTemp,i,1)} \xB0C`,targetStr:"",cls:G(l.waterTemp,[18,22],2)});!c.length&&e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,i,1)} \xB0C`,targetStr:"",cls:G(e.temp,n,1.5)})}else s==="pests"&&(e.temp!==null&&c.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(e.temp,i,1)} \xB0C`,targetStr:"",cls:G(e.temp,n,1.5)}),e.rh!==null&&c.push({label:r.col_rh,valStr:`${_(e.rh,i,0)}%`,targetStr:"",cls:G(e.rh,o.rh_pct,5)}));return c.length?p`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${r.live_diag_title.replace("{tent}",a.name)}
      </div>
      <div class="live-grid">${c.map(Yt)}</div>
    </div>
  `:f}var _r=N`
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
    font-size: var(--kc-hero-title-size, 1.25rem);
    font-weight: 600;
    line-height: 1.25;
  }
  .subtitle {
    font-size: var(--kc-font-m, 0.875rem);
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
    flex: 1 1 190px;
    background-color: var(--kc-surface-card, var(--ha-card-background, #fff));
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
`;var br={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},Jt=a=>(...e)=>({_$litDirective$:a,values:e}),Qt=class{constructor(e){}get _$AU(){return this._$AM._$AU}_$AT(e,t,r){this._$Ct=e,this._$AM=t,this._$Ci=r}_$AS(e,t){return this.update(e,t)}update(e,t){return this.render(...t)}};var yt=class extends Qt{constructor(e){if(super(e),this.it=f,e.type!==br.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(e){if(e===f||e==null)return this._t=void 0,this.it=e;if(e===ht)return e;if(typeof e!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(e===this.it)return this._t;this.it=e;let t=[e];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}};yt.directiveName="unsafeHTML",yt.resultType=1;var ut=Jt(yt);var vr=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function $e(a){return vr[a%vr.length]}function gt(a,e,t){return Math.min(t,Math.max(e,a))}function Ei(a){let e=String(a||"").split("/")[0].split("(")[0].trim();return e.length>13?`${e.slice(0,12)}\u2026`:e}function xr({phases:a,metric:e="vpd",lang:t="en",sep:r=".",activePhase:i=null,activeEntries:s=null,live:o=null,liveEntries:n=null,t:c={}}){let l=Array.isArray(a)?a:[];if(l.length===0)return"";let u=640,d=204,h=44,g=16,m=16,v=40,w=u-h-g,k=d-m-v,E=w/l.length,T={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},C=T[e]||T.vpd,D=x=>h+E*(x+.5),L=x=>m+k*(1-(gt(x,C.min,C.max)-C.min)/(C.max-C.min)),Z=C.ticks.map(x=>{let A=L(x).toFixed(1);return`
        <line x1="${h}" y1="${A}" x2="${u-g}" y2="${A}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${h-6}" y="${(Number(A)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${S(_(x,r,e==="vpd"?1:0))}</text>
      `}).join(""),M=new Set;if(Array.isArray(s)&&s.length>0)for(let x of s)x?.phase&&M.add(x.phase);else i&&M.add(i);let $=l.map((x,A)=>{if(!M.has(x.phase))return"";let P=(h+E*A+2).toFixed(1),j=Math.max(4,E-4).toFixed(1);return`<rect x="${P}" y="${m}" width="${j}" height="${k}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),y=(x,A,P,j=0,Y=10)=>{let W=[],ot=[];for(let R=0;R<l.length;R++){let q=x(l[R]);if(!Array.isArray(q)||q.length<2)continue;let rt=D(R)+j,Et=L(q[1]),Pt=L(q[0]);W.push({x:rt,yHi:Et,yLo:Pt});let te=Math.max(3,Pt-Et),Wr=`${l[R].names?.[t]||l[R].names?.en||l[R].phase}: ${_(q[0],r,C.dec)}\u2013${_(q[1],r,C.dec)} ${C.unit}`;ot.push(`<rect x="${(rt-Y/2).toFixed(1)}" y="${Et.toFixed(1)}" width="${Y}" height="${te.toFixed(1)}" rx="3" fill="${A}" stroke="${P}" stroke-width="1.2"><title>${S(Wr)}</title></rect>`)}let dt="";if(W.length>=2){let R=W.map(rt=>`${rt.x.toFixed(1)},${rt.yHi.toFixed(1)}`).join(" "),q=[...W].reverse().map(rt=>`${rt.x.toFixed(1)},${rt.yLo.toFixed(1)}`).join(" ");dt=`<polygon points="${R} ${q}" fill="${A}" fill-opacity="0.28" />`}return`${dt}${ot.join("")}`},z="",b=[];if(e==="temp")z+=y(x=>x.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),z+=y(x=>x.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),b=[{color:"rgba(255, 152, 0, 0.85)",label:c.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:c.chart_night_temp||"Night \xB0C"}];else if(e==="rh"){z+=y(A=>A.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let x=l.map((A,P)=>Number.isFinite(A.hard_max_rh_pct)?`${D(P).toFixed(1)},${L(A.hard_max_rh_pct).toFixed(1)}`:null).filter(A=>!!A);x.length>=2&&(z+=`<polyline points="${x.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),b=[{color:"rgba(33, 150, 243, 0.85)",label:c.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:c.chart_rh_cap||"Max RH cap",dashed:!0}]}else e==="dli"?(z+=y(x=>x.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),b=[{color:"rgba(230, 162, 0, 0.92)",label:c.chart_target_band||"Target band"}]):(z+=y(x=>x.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),b=[{color:"rgba(76, 175, 80, 0.88)",label:c.chart_target_band||"Target band"}]);let K="",F=[];if(Array.isArray(n)&&n.length>0)n.forEach((x,A)=>{let P=x?.phase?l.findIndex(Y=>Y.phase===x.phase):-1,j=x?.live?.[C.key];P>=0&&typeof j=="number"&&Number.isFinite(j)&&F.push({name:x.name||c.chart_live_marker||"Live",phaseIdx:P,val:j,color:$e(A)})});else{let x=i?l.findIndex(P=>P.phase===i):-1,A=o?.[C.key];x>=0&&typeof A=="number"&&Number.isFinite(A)&&F.push({name:o?.tentName||c.chart_live_marker||"Live",phaseIdx:x,val:A,color:$e(0)})}let B=new Map;for(let x of F){let A=B.get(x.phaseIdx)||[];A.push(x),B.set(x.phaseIdx,A)}for(let x of B.values()){let A=Math.min(16,(E-10)/Math.max(1,x.length));x.forEach((P,j)=>{let Y=(j-(x.length-1)/2)*A,W=D(P.phaseIdx)+Y,ot=L(P.val),dt=`${_(P.val,r,C.dec)} ${C.unit}`,q=ot<m+22||x.length>1&&j%2===1?Math.min(m+k-4,ot+16):Math.max(m+10,ot-10);K+=`
        <g>
          <title>${S(P.name)}: ${S(dt)}</title>
          <circle cx="${W.toFixed(1)}" cy="${ot.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${P.color}" stroke-width="2.5" />
          <circle cx="${W.toFixed(1)}" cy="${ot.toFixed(1)}" r="2.6" fill="${P.color}" />
          <text x="${W.toFixed(1)}" y="${q.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${S(dt)}</text>
        </g>
      `,b.push({color:P.color,label:P.name,dot:!0})})}let et=l.map((x,A)=>{let P=x.names?.[t]||x.names?.en||x.phase,j=Ei(P),Y=M.has(x.phase);return`<text x="${D(A).toFixed(1)}" y="${d-22}" text-anchor="middle" font-size="10" font-weight="${Y?"700":"500"}" fill="${Y?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${S(P)}</title>${S(j)}</text>`}).join(""),st=b.map(x=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${x.dot?"chart-swatch-dot":""} ${x.dashed?"chart-swatch-dashed":""}" style="--swatch: ${x.color};"></span>
          ${S(x.label)}
        </span>
      `).join(""),V=`${c.chart_phase_title||"Phase targets"} (${C.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${u} ${d}" role="img" aria-label="${S(V)}">
        ${Z}
        ${$}
        ${z}
        ${K}
        ${et}
        <text x="${h}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${S(C.unit)}</text>
      </svg>
      <div class="chart-legend">${st}</div>
    </div>
  `}function yr({airTemp:a,rh:e,leafOffset:t,sep:r=".",live:i=null,tentName:s=null,t:o={}}){let L=12.363636363636363,Z=(R,q)=>R<.4||q<2?"rgba(244, 67, 54, 0.34)":R<=.8?"rgba(33, 150, 243, 0.32)":R<=1.2?"rgba(76, 175, 80, 0.36)":R<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",M="";for(let R=0;R<11;R++){let q=85-(R+.5)*5;for(let rt=0;rt<10;rt++){let Et=14+(rt+.5)*2,Pt=At(Et,q,t),te=(36+rt*31.4).toFixed(1),je=(12+R*L).toFixed(1);M+=`<rect x="${te}" y="${je}" width="${(31.4+.4).toFixed(1)}" height="${(L+.4).toFixed(1)}" fill="${Z(Pt.leafVpd,Pt.spreadC)}" />`}}let $=R=>36+(gt(R,14,34)-14)/20*314,y=R=>12+(1-(gt(R,30,85)-30)/55)*136,z=[14,18,22,26,30,34].map(R=>`<text x="${$(R).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${R}\xB0</text>`).join(""),b=[30,50,70,85].map(R=>`<text x="31" y="${(y(R)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${R}%</text>`).join(""),K=s||o.chart_live_marker||"Live",F="",B=i?.temp,et=i?.rh,st=typeof B=="number"&&Number.isFinite(B)&&typeof et=="number"&&Number.isFinite(et);if(st){let R=$(B).toFixed(1),q=y(et).toFixed(1);F=`<circle cx="${R}" cy="${q}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${S(K)}: ${S(_(B,r,1))} \xB0C / ${S(_(et,r,0))}%</title></circle>`}let V=$(a),x=y(e),A=At(a,e,t),P=`${_(A.leafVpd,r,2)} kPa`,j=54,Y=V+8+j>350?V-8-j:V+8,W=gt(x-9,14,130),dt=[{color:"rgba(244, 67, 54, 0.55)",label:o.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:o.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:o.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:o.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:o.chart_vpd_high||">1.6"},...st?[{color:"var(--primary-color, #03a9f4)",label:K,dot:!0}]:[]].map(R=>`<span class="chart-legend-item"><span class="chart-swatch ${R.dot?"chart-swatch-dot":""}" style="--swatch: ${R.color};"></span>${S(R.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${S(o.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${M}
        <line x1="${V.toFixed(1)}" y1="12" x2="${V.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${x.toFixed(1)}" x2="350" y2="${x.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${F}
        <circle cx="${V.toFixed(1)}" cy="${x.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${Y.toFixed(1)}" y="${W.toFixed(1)}" width="${j}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(Y+j/2).toFixed(1)}" y="${(W+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${S(P)}</text>
        ${z}
        ${b}
      </svg>
      <div class="chart-legend">${dt}</div>
    </div>
  `}function wr({dli:a,targetBand:e=null,liveDli:t=null,tentName:r=null,sep:i=".",t:s={}}){let m=M=>10+gt(M,0,60)/60*340,v=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],w=v.map(M=>{let $=m(M.from),y=m(M.to)-$;return`<rect x="${$.toFixed(1)}" y="24" width="${y.toFixed(1)}" height="16" fill="${M.color}" />`}).join(""),k="";if(Array.isArray(e)&&e.length>=2){let M=m(e[0]),$=m(e[1]);k=`<rect x="${M.toFixed(1)}" y="22" width="${Math.max(4,$-M).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let E=r||s.chart_live_marker||"Live",T="",C=typeof t=="number"&&Number.isFinite(t);C&&(T=`<circle cx="${m(t).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${S(E)}: ${S(_(t,i,1))} mol/m\xB2/d</title></circle>`);let D=m(a),L=`${_(a,i,1)} mol/m\xB2/d`,Z=C?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${S(E)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${S(s.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${w}</g>
        ${v.map(M=>`<text x="${((m(M.from)+m(M.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${M.label}</text>`).join("")}
        ${k}
        ${T}
        <line x1="${D.toFixed(1)}" y1="19" x2="${D.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${D.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${gt(D,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${S(L)}</text>
      </svg>
      ${Z}
    </div>
  `}function $r({dayRh:a,nightRh:e,tentAh:t,roomAh:r,sep:i=".",t:s={}}){let d=L=>82-gt(L,0,100)/100*64,h=e>=75?"rgba(244, 67, 54, 0.72)":e>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",g=d(70),m=Math.max(20,t*1.15,r*1.15),v=L=>82-gt(L,0,m)/m*64,w=t-r,k=w>=1?"rgba(76, 175, 80, 0.72)":w>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",E=Math.max(2,82-d(a)),T=Math.max(2,82-d(e)),C=Math.max(2,82-v(t)),D=Math.max(2,82-v(r));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${S(s.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${S(s.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${g.toFixed(1)}" x2="164" y2="${g.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(g-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${d(a).toFixed(1)}" width="36" height="${E.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(d(a)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${S(_(a,i,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${S(s.chart_day_short||"Day")}</text>
        <rect x="98" y="${d(e).toFixed(1)}" width="36" height="${T.toFixed(1)}" rx="4" fill="${h}" />
        <text x="116" y="${(d(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${S(_(e,i,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${S(s.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${S(s.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${v(t).toFixed(1)}" width="36" height="${C.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(v(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${S(_(t,i,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${S(s.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${v(r).toFixed(1)}" width="36" height="${D.toFixed(1)}" rx="4" fill="${k}" />
        <text x="296" y="${(v(r)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${S(_(r,i,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${S(s.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function kr({substrates:a,lang:e="en",sep:t=".",activeSub:r=null,activeEntries:i=null,liveZones:s=null,t:o={}}){let n=Array.isArray(a)?a:[];if(n.length===0)return"";let c=640,l=30,u=152,d=20,h=14,g=24,m=h+n.length*l+g,v=c-u-d,w=$=>u+gt($,0,100)/100*v,k=new Set;if(Array.isArray(i)&&i.length>0){for(let $ of i)if(Array.isArray($?.substrates))for(let y of $.substrates)k.add(y)}else r&&k.add(r);let E=Array.isArray(s)?s:[],T=[0,25,50,75,100].map($=>{let y=w($).toFixed(1);return`
        <line x1="${y}" y1="${h}" x2="${y}" y2="${m-g}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${y}" y="${m-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${$}%</text>
      `}).join(""),C=[],D=0,L=n.map(($,y)=>{let z=h+y*l,b=k.has($.substrate),K=$.names?.[e]||$.names?.en||$.substrate,F=Array.isArray($.veg_vwc_pct)?$.veg_vwc_pct:[0,0],B=Array.isArray($.flower_vwc_pct)?$.flower_vwc_pct:[0,0],et=w(F[0]),st=Math.max(4,w(F[1])-et),V=w(B[0]),x=Math.max(4,w(B[1])-V),A=E.filter(j=>j.substrate===$.substrate&&typeof j.vwc=="number"&&Number.isFinite(j.vwc)),P=A.map((j,Y)=>{let W=$e(D++),ot=j.label||j.name||o.chart_live_marker||"Live";C.push({color:W,label:ot,dot:!0});let dt=w(j.vwc).toFixed(1),R=A.length>1?(Y-(A.length-1)/2)*5:0,q=(z+l/2+R).toFixed(1);return`<circle cx="${dt}" cy="${q}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${W}" stroke-width="2.2"><title>${S(ot)}: ${S(_(j.vwc,t,1))}% VWC</title></circle>`}).join("");return`
        ${b?`<rect x="2" y="${z+2}" width="${c-4}" height="${l-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${u-8}" y="${z+18}" text-anchor="end" font-size="10.5" font-weight="${b?"700":"500"}" fill="${b?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${S(K)}</text>
        <rect x="${et.toFixed(1)}" y="${z+6}" width="${st.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${S(o.chart_vwc_veg||"Veg VWC")}: ${S(_(F[0],t))}\u2013${S(_(F[1],t))}%</title></rect>
        <rect x="${V.toFixed(1)}" y="${z+16}" width="${x.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${S(o.chart_vwc_flower||"Flower VWC")}: ${S(_(B[0],t))}\u2013${S(_(B[1],t))}%</title></rect>
        ${P}
      `}).join(""),M=[{color:"rgba(76, 175, 80, 0.72)",label:o.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:o.chart_vwc_flower||"Flower VWC"},...C].map($=>`<span class="chart-legend-item"><span class="chart-swatch ${$.dot?"chart-swatch-dot":""}" style="--swatch: ${$.color};"></span>${S($.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${c} ${m}" role="img" aria-label="${S(o.chart_vwc_title||"Substrate VWC corridors")}">
        ${T}
        ${L}
      </svg>
      <div class="chart-legend">${M}</div>
    </div>
  `}function Sr({loc:a,inputs:e,activeCtx:t,hasLive:r,calcDirty:i,live:s,callbacks:o}){let n=a.ui,c=hr(e,a,t),{sep:l,isRev:u,metrics:d,mix:h}=c,g=t?.name||null,m=wr({dli:c.dli,targetBand:t?.targets?.dli,liveDli:s?.dli,tentName:g,sep:l,t:n}),v=yr({airTemp:e.airTemp,rh:e.rh,leafOffset:e.leafOffset,sep:l,live:s,tentName:g,t:n}),w=$r({dayRh:e.rh,nightRh:c.nightRh,tentAh:c.tentAh,roomAh:c.roomAh,sep:l,t:n}),k=T=>C=>{let D=C.target;if(!D)return;let L=Number(D.value);Number.isFinite(L)&&o.onSliderInput(T,L)},E=t?.name?` (${t.name})`:"";return p`
    <div data-calc-toolbar>
      ${r&&i?p`
            <div class="calc-toolbar">
              <button
                type="button"
                class="mini-btn"
                id="btn-reset-live"
                @click=${()=>o.onResetLive()}
              >
                ↺ ${n.calc_reset_live||"Reset to live values"}${E}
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
          ${[12,18,20].map(T=>{let C=T===12?n.calc_preset_12:T===18?n.calc_preset_18:n.calc_preset_20;return p`
              <button
                type="button"
                class="mini-btn ${e.hours===T?"active":""}"
                aria-pressed=${e.hours===T?"true":"false"}
                data-hours=${T}
                @click=${()=>o.onSelectHoursPreset(T)}
              >
                ${C}
              </button>
            `})}
        </div>
        ${u?p`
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
                @input=${k("targetDli")}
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
                @input=${k("ppfd")}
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
          @input=${k("hours")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${u?n.calc_req_ppfd:n.calc_dli_out}</div>
            <div class="metric-value" id="out-dli">
              ${u?p`${c.effPpfd} <small>µmol/m²/s</small>`:p`${_(c.dli,l,1)} <small>mol/m²/d</small>`}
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
              </span>`:f}
        </div>
        <div data-chart-slot="dli">${ut(m)}</div>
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
          @input=${k("airTemp")}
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
          @input=${k("rh")}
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
          @input=${k("leafOffset")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_vpd}</div>
            <div class="metric-value" id="out-vpd">
              ${_(d.leafVpd,l,2)} <small>kPa</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_temp}</div>
            <div class="metric-value" id="out-leaf-temp">
              ${_(d.leafTempC,l,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dew_point}</div>
            <div class="metric-value" id="out-dp">
              ${_(d.dewPointC,l,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dp_spread}</div>
            <div class="metric-value" id="out-spread">
              ${_(d.spreadC,l,1)} <small>°C</small>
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
              </span>`:f}
        </div>
        <div data-chart-slot="vpd">${ut(v)}</div>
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
          @input=${k("nightTemp")}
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
          @input=${k("roomTemp")}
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
          @input=${k("roomRh")}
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
        <div data-chart-slot="night">${ut(w)}</div>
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
          @input=${k("ecVal")}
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
          @input=${k("tapEc")}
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
          @input=${k("baseEc")}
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
          @input=${k("mixLiters")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tap_out}</div>
            <div class="metric-value" id="out-tap-l">
              ${_(h.tapL,l,1)} <small>L</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_ro_out}</div>
            <div class="metric-value" id="out-ro-l">
              ${_(h.roL,l,1)} <small>L</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-mix-badge" class="badge badge-ok">${c.mixNote}</span>
        </div>
      </div>
    </div>
  `}function Pi({loc:a,handbookMode:e,search:t}){let r=t.trim().toLowerCase();if(e==="glossary"){let o=Array.isArray(a.glossary)?a.glossary:[];return{matched:(r?o.filter(c=>[c.term,c.def,c.cat].join(" ").toLowerCase().includes(r)):o).length,total:o.length}}let i=Array.isArray(a.chapters)?a.chapters:[];return{matched:(r?i.filter(o=>[o.num,o.title,o.keywords||"",...o.points||[]].join(" ").toLowerCase().includes(r)):i).length,total:i.length}}function Lr({loc:a,handbookMode:e,search:t,docsUrl:r,callbacks:i}){let s=a.ui,o=e==="glossary",n=o?s.glossary_search_placeholder:s.search_placeholder,c=a.glossary_file||"glossary.md",l=t.trim().toLowerCase(),u=Pi({loc:a,handbookMode:e,search:t}),d;if(o){let g=(Array.isArray(a.glossary)?a.glossary:[]).filter(m=>l?[m.term,m.def,m.cat].join(" ").toLowerCase().includes(l):!0);d=g.length>0?g.map(m=>p`
              <div class="chapter-card">
                <div class="chapter-head">
                  <strong>${m.term}</strong>
                  <span class="badge badge-soft">${m.cat}</span>
                </div>
                <p class="hint" style="margin: 4px 0 6px;">${m.def}</p>
                <a
                  class="link-btn"
                  href=${r(m.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):p`<p class="hint">${s.no_glossary_matches}</p>`}else{let g=(Array.isArray(a.chapters)?a.chapters:[]).filter(m=>l?[m.num,m.title,m.keywords||"",...m.points||[]].join(" ").toLowerCase().includes(l):!0);d=g.length>0?g.map(m=>p`
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${m.num}</span>
                    <strong>${m.title}</strong>
                  </span>
                </div>
                <ul class="clean-list">
                  ${(m.points||[]).map(v=>p`<li>${v}</li>`)}
                </ul>
                <a
                  class="link-btn"
                  href=${r(m.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):p`<p class="hint">${s.no_matches}</p>`}return p`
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
          @input=${h=>{let g=h.target;g&&i.onSearchInput(g.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${u.matched} / ${u.total}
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
                >${s.open_glossary} ↗</a
              >
            </p>
          `:f}
    </div>
  `}var Ut=class extends yt{};Ut.directiveName="unsafeSVG",Ut.resultType=2;var ke=Jt(Ut);var ji=/^https?:\/\/[^\s<>"']+$/i;function wt(a){let e=S(a),t=[],r=o=>{let n=t.length;return t.push(o),`\0TOK${n}\0`},s=e.replace(/`([^`\n]+)`/g,(o,n)=>r(`<code>${n}</code>`)).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(o,n,c)=>{let l=c.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");if(!ji.test(l))return n;let u=S(l),d=n.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/__([^_\n]+)__/g,"<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");return r(`<a href="${u}" target="_blank" rel="noopener noreferrer">${d}</a>`)});s=s.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),s=s.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),s=s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");for(let o=0;o<2;o+=1)s=s.replace(/\u0000TOK(\d+)\u0000/g,(n,c)=>{let l=Number(c);return t[l]??""});return s}function Se(a){return a.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(t=>t.trim())}function Cr(a){let e=Se(a);return e.length>=2&&e.every(t=>/^:?-{3,}:?$/.test(t))}function Mr(a){let e=String(a||"").replace(/\r\n?/g,`
`).trim();if(!e)return"";let t=e.split(`
`),r=[],i=0;for(;i<t.length;){let s=t[i],o=s.trim();if(!o){i+=1;continue}if(/^```/.test(o)){let l=[];for(i+=1;i<t.length&&!/^```/.test(t[i].trim());)l.push(t[i]),i+=1;i<t.length&&(i+=1),r.push(`<pre class="ai-md-code"><code>${S(l.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(o)){r.push("<hr>"),i+=1;continue}let n=/^(#{1,6})\s+(.+?)\s*#*$/.exec(o);if(n){let u=n[1].length<=2?"h3":"h4";r.push(`<${u}>${wt(n[2])}</${u}>`),i+=1;continue}if(o.includes("|")&&i+1<t.length&&Cr(t[i+1])){let l=Se(s);i+=2;let u=[];for(;i<t.length&&t[i].trim()!==""&&t[i].includes("|");)u.push(Se(t[i])),i+=1;let d=`<thead><tr>${l.map(g=>`<th>${wt(g)}</th>`).join("")}</tr></thead>`,h=u.length?`<tbody>${u.map(g=>`<tr>${l.map((m,v)=>`<td>${wt(g[v]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";r.push(`<div class="ai-md-table-wrap"><table>${d}${h}</table></div>`);continue}if(/^>\s?/.test(o)){let l=[];for(;i<t.length&&/^>\s?/.test(t[i].trim());)l.push(t[i].trim().replace(/^>\s?/,"")),i+=1;r.push(`<blockquote>${l.map(u=>wt(u)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(o)){let l=[];for(;i<t.length&&/^[-*•]\s+/.test(t[i].trim());)l.push(`<li>${wt(t[i].trim().replace(/^[-*•]\s+/,""))}</li>`),i+=1;r.push(`<ul>${l.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(o)){let l=[];for(;i<t.length&&/^\d+[.)]\s+/.test(t[i].trim());)l.push(`<li>${wt(t[i].trim().replace(/^\d+[.)]\s+/,""))}</li>`),i+=1;r.push(`<ol>${l.join("")}</ol>`);continue}let c=[];for(;i<t.length&&t[i].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(t[i].trim())&&!(t[i].includes("|")&&i+1<t.length&&Cr(t[i+1]));)c.push(wt(t[i].trim())),i+=1;c.length&&r.push(`<p>${c.join("<br>")}</p>`)}return r.join(`
`)}var Ii=["M60 74 C56 64 53 56 51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 C67 56 64 64 60 74 Z","M58 74 C49 66 42 58 37 52 L40 50 L33 43 L36 41 L29 34 L32 32 L26 28 L21 24 L29 26 L31 23 L37 29 L39 27 L45 34 L47 32 L52 42 L54 41 C56 50 58 62 58 74 Z","M62 74 C71 66 78 58 83 52 L80 50 L87 43 L84 41 L91 34 L88 32 L94 28 L99 24 L91 26 L89 23 L83 29 L81 27 L75 34 L73 32 L68 42 L66 41 C64 50 62 62 62 74 Z","M57 75 C46 74 36 71 28 67 L30 65 L22 62 L24 59 L17 57 L11 53 L19 53 L21 51 L29 53 L31 51 L39 55 L41 53 C48 58 53 66 57 75 Z","M63 75 C74 74 84 71 92 67 L90 65 L98 62 L96 59 L103 57 L109 53 L101 53 L99 51 L91 53 L89 51 L81 55 L79 53 C72 58 67 66 63 75 Z"],Di=["M60 73 Q60 44 60 15","M58 73 Q42 51 24 27","M62 73 Q78 51 96 27","M57 74 Q36 65 15 54","M63 74 Q84 65 105 54"],Fi=["M60 58 L54 51 M60 58 L66 51","M60 47 L53 40 M60 47 L67 40","M60 36 L55 30 M60 36 L65 30","M60 26 L57 21 M60 26 L63 21","M47 58 L39 54 M47 58 L46 49","M39 47 L31 44 M39 47 L38 38","M31 36 L26 34 M31 36 L32 30","M73 58 L81 54 M73 58 L74 49","M81 47 L89 44 M81 47 L82 38","M89 36 L94 34 M89 36 L88 30","M41 66 L34 66 M41 66 L38 60","M28 60 L22 60 M28 60 L26 55","M79 66 L86 66 M79 66 L82 60","M92 60 L98 60 M92 60 L94 55"];function tt(a){let e=a.veinWidth??1.25,t=a.lateralWidth??.65,r=a.lateralOpacity??.68,i=a.petioleColor??a.stroke,s=a.defs?`<defs>${a.defs}</defs>`:"",o=Ii.map(l=>`<path d="${l}" fill="${a.fill}" stroke="${a.stroke}" stroke-width="1.15" stroke-linejoin="round"/>`).join(""),n=Di.map(l=>`<path d="${l}" stroke="${a.veinColor}" stroke-width="${e}" stroke-linecap="round" fill="none"/>`).join(""),c=Fi.map(l=>`<path d="${l}" stroke="${a.veinColor}" stroke-width="${t}" stroke-linecap="round" fill="none" opacity="${r}"/>`).join("");return`${s}${a.underlay??""}<path d="M60 73 Q60.5 83 59.5 91" stroke="${i}" stroke-width="2.5" stroke-linecap="round" fill="none"/>${o}${n}${c}${a.extra??""}`}function Tr(a){let e="#2e9e5b",t="rgba(46, 158, 91, 0.22)",r="#7b8d81",i=a==="lower"||a==="whole"?e:r,s=a==="upper"||a==="whole"?e:r,o=a==="flowers"||a==="whole"?"#d99b26":r,n=a==="whole"?e:r,c="";return a==="lower"?c=`<ellipse cx="24" cy="40" rx="20" ry="7.5" fill="${t}"/>`:a==="upper"?c=`<ellipse cx="24" cy="24" rx="18" ry="7" fill="${t}"/>`:a==="flowers"?c='<ellipse cx="24" cy="11.5" rx="9" ry="9" fill="rgba(217, 155, 38, 0.24)"/>':a==="whole"&&(c=`<ellipse cx="24" cy="28" rx="20" ry="22" fill="${t}"/>`),`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      ${c}
      <path d="M13 51 L15.5 61 H32.5 L35 51 Z" fill="none" stroke="${r}" stroke-width="1.5" stroke-linejoin="round"/>
      <line x1="11.5" y1="51" x2="36.5" y2="51" stroke="${r}" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M24 51 L24 14" stroke="${n}" stroke-width="2" stroke-linecap="round"/>
      <path d="M24 39 L15 34 M24 39 L33 34 M24 25 L16 21 M24 25 L32 21" stroke="${n}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M24 4 C27 7 29.5 11 28 16 C26.5 18 21.5 18 20 16 C18.5 11 21 7 24 4 Z" fill="${o}" opacity="0.95"/>
      <path d="M21 13 C18 11 17 13 19 16 M27 13 C30 11 31 13 29 16" stroke="${o}" stroke-width="1.3" stroke-linecap="round" fill="none"/>
      <path d="M23 24 C15 19 10 20 7 24 L11 25 L9 27 C14 27 19 26 23 24 Z" fill="${s}"/>
      <path d="M25 24 C33 19 38 20 41 24 L37 25 L39 27 C34 27 29 26 25 24 Z" fill="${s}"/>
      <path d="M23 39 C13 34 8 36 4 41 L9 41.5 L7 44 C13 44 19 42 23 39 Z" fill="${i}"/>
      <path d="M25 39 C35 34 40 36 44 41 L39 41.5 L41 44 C35 44 29 42 25 39 Z" fill="${i}"/>
      ${a==="pests"?`<circle cx="32" cy="34" r="9.5" fill="rgba(217, 83, 79, 0.14)" stroke="#d9534f" stroke-width="1.5"/>
         <line x1="39" y1="41" x2="45" y2="47" stroke="#d9534f" stroke-width="2.2" stroke-linecap="round"/>
         <circle cx="30" cy="32" r="1.4" fill="#d9534f"/>
         <circle cx="35" cy="36" r="1.2" fill="#d9534f"/>
         <circle cx="29" cy="37" r="1" fill="#d9534f"/>`:""}
    </svg>
  `}function Ar(a){let e=`fg-${a}`,t="";switch(a){case"n_def":t=tt({defs:`<radialGradient id="${e}-bg" cx="50%" cy="76%" r="72%">
          <stop offset="0%" stop-color="#a8ba45"/>
          <stop offset="55%" stop-color="#d8cd4e"/>
          <stop offset="100%" stop-color="#efe06a"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#8c8427",veinColor:"#a89f36",veinWidth:1.15});break;case"mg_def":t=tt({defs:`<radialGradient id="${e}-bg" cx="50%" cy="68%" r="68%">
          <stop offset="0%" stop-color="#87b848"/>
          <stop offset="48%" stop-color="#dfc443"/>
          <stop offset="100%" stop-color="#e5b835"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#296935",veinColor:"#1d6b2f",veinWidth:2.05,lateralWidth:1.1,lateralOpacity:.92});break;case"k_def":t=tt({defs:`<radialGradient id="${e}-bg" cx="50%" cy="64%" r="62%">
          <stop offset="0%" stop-color="#3c8e4b"/>
          <stop offset="68%" stop-color="#589f52"/>
          <stop offset="86%" stop-color="#d49635"/>
          <stop offset="100%" stop-color="#b84a1c"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#8f3714",veinColor:"#286432",petioleColor:"#316939",extra:'<path d="M51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 M29 34 L26 28 L21 24 L29 26 L31 23 M91 34 L94 28 L99 24 L91 26 L89 23 M17 57 L11 53 L19 53 M103 57 L109 53 L101 53" stroke="#9e3d14" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'});break;case"p_def":t=tt({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#225247"/>
          <stop offset="55%" stop-color="#2b6152"/>
          <stop offset="100%" stop-color="#1e4942"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#183832",veinColor:"#48375c",petioleColor:"#6d3b6e",extra:'<g opacity="0.82"><ellipse cx="59" cy="39" rx="5.5" ry="7.5" fill="#6f3e73"/><ellipse cx="42" cy="49" rx="5" ry="3.8" fill="#7c4738"/><ellipse cx="77" cy="48" rx="5.2" ry="3.8" fill="#6f3e73"/><ellipse cx="32" cy="60" rx="4" ry="2.8" fill="#5e3263"/><ellipse cx="86" cy="59" rx="4.2" ry="2.8" fill="#7c4738"/></g>'});break;case"ca_def":t=tt({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#53a458"/>
          <stop offset="100%" stop-color="#3c8646"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#265c2e",veinColor:"#2d6d37",extra:'<g><circle cx="57" cy="33" r="4.1" fill="#d9c64a" opacity="0.55"/><circle cx="57" cy="33" r="2.7" fill="#8f3816"/><circle cx="63" cy="46" r="3.6" fill="#d9c64a" opacity="0.5"/><circle cx="63" cy="46" r="2.3" fill="#7d2f12"/><circle cx="42" cy="47" r="3.8" fill="#d9c64a" opacity="0.5"/><circle cx="42" cy="47" r="2.5" fill="#993e1a"/><circle cx="77" cy="43" r="3.5" fill="#d9c64a" opacity="0.5"/><circle cx="77" cy="43" r="2.2" fill="#8f3816"/><circle cx="30" cy="59" r="3.1" fill="#d9c64a" opacity="0.5"/><circle cx="30" cy="59" r="2.0" fill="#7d2f12"/><circle cx="88" cy="58" r="3.2" fill="#d9c64a" opacity="0.5"/><circle cx="88" cy="58" r="2.1" fill="#943b18"/></g>'});break;case"fe_lock":t=tt({defs:`<radialGradient id="${e}-bg" cx="50%" cy="62%" r="62%">
          <stop offset="0%" stop-color="#f7ea59"/>
          <stop offset="70%" stop-color="#f2dd46"/>
          <stop offset="100%" stop-color="#e3ca36"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#1d6b2d",veinColor:"#146627",veinWidth:2.15,lateralWidth:1.2,lateralOpacity:.95});break;case"s_def":t=tt({defs:`<radialGradient id="${e}-bg" cx="50%" cy="74%" r="68%">
          <stop offset="0%" stop-color="#f0ec65"/>
          <stop offset="52%" stop-color="#d2e45c"/>
          <stop offset="100%" stop-color="#8ec458"/>
        </radialGradient>`,fill:`url(#${e}-bg)`,stroke:"#6f8f2d",veinColor:"#a2b842",veinWidth:1.1});break;case"ph_fluct":t=tt({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5da357"/>
          <stop offset="100%" stop-color="#428246"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#2d5c30",veinColor:"#2c6132",extra:'<path d="M55 26 Q64 29 63 42 Q54 39 55 26 Z" fill="#e0b234" opacity="0.9"/><path d="M38 42 Q49 41 47 51 Q37 51 38 42 Z" fill="#9c451d" opacity="0.85"/><path d="M72 41 Q84 39 83 50 Q72 52 72 41 Z" fill="#e0b234" opacity="0.88"/><circle cx="62" cy="54" r="3.4" fill="#823716" opacity="0.88"/><path d="M22 57 Q31 54 32 62 Q24 64 22 57 Z" fill="#c77a28" opacity="0.85"/>'});break;case"ec_burn":t=tt({defs:`<linearGradient id="${e}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3c8f49"/>
          <stop offset="100%" stop-color="#2c7539"/>
        </linearGradient>`,fill:`url(#${e}-bg)`,stroke:"#1f5428",veinColor:"#266330",extra:'<g><path d="M57.5 20 L60 11 L62.5 20 Z" fill="#d9b23a"/><path d="M58.4 17.5 L60 11 L61.6 17.5 Z" fill="#7c2f10"/><path d="M27 29 L21 24 L29 25 Z" fill="#d9b23a"/><path d="M25.5 27.5 L21 24 L27.5 25 Z" fill="#7c2f10"/><path d="M93 29 L99 24 L91 25 Z" fill="#d9b23a"/><path d="M94.5 27.5 L99 24 L92.5 25 Z" fill="#7c2f10"/><path d="M18 56 L11 53 L19 52.5 Z" fill="#7c2f10"/><path d="M102 56 L109 53 L101 52.5 Z" fill="#7c2f10"/></g>'});break;case"pm":t=tt({defs:`<radialGradient id="${e}-pm" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
          <stop offset="62%" stop-color="#ecf2ed" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#dce6de" stop-opacity="0"/>
        </radialGradient>`,fill:"#428b4d",stroke:"#23542b",veinColor:"#2a6333",extra:`<g><ellipse cx="59" cy="36" rx="9" ry="6.8" fill="url(#${e}-pm)"/><ellipse cx="44" cy="49" rx="8" ry="5.6" fill="url(#${e}-pm)"/><ellipse cx="77" cy="46" rx="8.5" ry="5.8" fill="url(#${e}-pm)"/><ellipse cx="30" cy="59" rx="6" ry="4" fill="url(#${e}-pm)"/><circle cx="59" cy="36" r="2.2" fill="#f7faf7"/><circle cx="77" cy="46" r="1.8" fill="#f7faf7"/></g>`});break;case"mites":t=tt({fill:"#468d4f",stroke:"#24572c",veinColor:"#2c6634",extra:`<g fill="#f5e678"><circle cx="57" cy="27" r="1.1"/><circle cx="62" cy="31" r="1.2"/><circle cx="58" cy="36" r="1.0"/><circle cx="63" cy="41" r="1.1"/><circle cx="44" cy="43" r="1.1"/><circle cx="48" cy="48" r="1.2"/><circle cx="41" cy="49" r="1.0"/><circle cx="74" cy="43" r="1.1"/><circle cx="79" cy="48" r="1.2"/><circle cx="73" cy="51" r="1.0"/><circle cx="32" cy="58" r="1.1"/><circle cx="87" cy="58" r="1.1"/></g>
        <g stroke="#e6f0e9" stroke-width="0.75" opacity="0.86" fill="none"><path d="M46 62 Q60 56 74 62"/><path d="M48 66 Q60 61 72 66"/><path d="M51 56 L69 68 M69 56 L51 68"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12.5" rx="3.2" ry="4" fill="#c97228"/><circle cx="10.8" cy="11.5" r="0.9" fill="#4f290d"/><circle cx="13.2" cy="11.5" r="0.9" fill="#4f290d"/><path d="M9 10 L6 8 M9 12 L5.5 12 M9 14 L6 16 M15 10 L18 8 M15 12 L18.5 12 M15 14 L18 16" stroke="#7d4416" stroke-width="0.9" stroke-linecap="round"/></g>`});break;case"thrips":t=tt({fill:"#438c4d",stroke:"#22542a",veinColor:"#2a6432",extra:`<path d="M56 26 Q63 32 58 41 Q64 47 59 55 M37 44 Q46 47 48 56 M76 41 Q82 47 74 56" stroke="#dce6ed" stroke-width="3.4" stroke-linecap="round" fill="none" opacity="0.88"/>
        <g fill="#1c2226"><circle cx="59" cy="31" r="1.0"/><circle cx="61" cy="44" r="1.1"/><circle cx="58" cy="52" r="0.9"/><circle cx="44" cy="49" r="1.0"/><circle cx="77" cy="48" r="1.0"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="1.6" ry="5.5" transform="rotate(28 12 12)" fill="#c9a536" stroke="#755c14" stroke-width="0.7"/></g>`});break;case"aphids":t=tt({fill:"#489151",stroke:"#25592c",veinColor:"#2c6834",extra:`<g fill="#b5e346" stroke="#3c691c" stroke-width="0.75">
          <ellipse cx="59" cy="61" rx="2.4" ry="3.3"/><ellipse cx="64" cy="66" rx="2.3" ry="3.1"/><ellipse cx="55" cy="68" rx="2.2" ry="3.0"/><ellipse cx="61" cy="54" rx="2.1" ry="2.8"/><ellipse cx="57" cy="76" rx="1.9" ry="2.6"/>
        </g>
        <path d="M58 58 L56 56 M60 58 L62 56 M63 63 L61 61 M65 63 L67 61" stroke="#3c691c" stroke-width="0.7" stroke-linecap="round"/>
        <ellipse cx="75" cy="52" rx="3.2" ry="2.4" fill="#d9f0ff" stroke="#7fb9e0" stroke-width="0.7" opacity="0.9"/>`});break;case"whiteflies":t=tt({fill:"#468f4f",stroke:"#25592c",veinColor:"#2b6734",extra:`<g fill="#ffffff" stroke="#8597a6" stroke-width="0.8" stroke-linejoin="round">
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
      </g>`;break;default:t=tt({fill:"#489451",stroke:"#25592c",veinColor:"#2c6834"})}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}var Ni=["live_climate","statistics","hardware"];function Hi(a){return Array.isArray(a.ai_sections)&&a.ai_sections.length>0?a.ai_sections:[...Ni]}function zi(a,e){if(e.selectedSections===null)return[...a];let t=new Set(e.selectedSections);return a.filter(r=>t.has(r))}function Oi(a,e,t,r,i){let s=i.ai_prompts;if(!s)return[];let o=[];return s.overall_label&&s.overall_text&&o.push({id:"overall",label:s.overall_label,text:s.overall_text}),s.climate_label&&s.climate_text&&o.push({id:"climate",label:s.climate_label,text:s.climate_text}),(t.includes("camera")||e.photos.length>0)&&s.leaf_photo_label&&s.leaf_photo_text&&o.push({id:"leaf_photo",label:s.leaf_photo_label,text:s.leaf_photo_text}),a.phase==="drying"||a.phase==="curing"?s.drying_label&&s.drying_text&&o.push({id:"drying",label:s.drying_label,text:s.drying_text}):s.phase_label&&s.phase_text&&o.push({id:"phase",label:s.phase_label,text:s.phase_text}),t.includes("energy")&&s.energy_label&&s.energy_text&&o.push({id:"energy",label:s.energy_label,text:s.energy_text}),s.symptom_label&&s.symptom_text&&r.cause&&o.push({id:`symptom_${r.id}`,label:s.symptom_label.replace("{cause}",r.cause),text:s.symptom_text.replace("{cause}",r.cause).replace("{symptom}",r.label)}),o}function Ui(a,e,t,r,i){if(!a||!a.ai_task_entity||!a.entities?.status||!e)return f;let s=Hi(a),o=zi(s,e),n=new Set(o),c=Oi(a,e,s,t,r),l=o.length===s.length?(r.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(s.length)):(r.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(o.length)).replace("{total}",String(s.length)),u=e.photos.length>=3,d=f;if(e.error)d=p`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${r.ai_error} ${e.error}
      </p>
    `;else if(e.result){let h=e.result.camera_attached?r.ai_cam_yes:e.result.camera_skipped_reason==="dark_period_guard"?r.ai_cam_dark:e.result.camera_skipped_reason==="disabled"&&r.ai_cam_disabled||r.ai_cam_no,g=Number(e.result.user_photos_attached||0),m=Mr(e.result.analysis||"");d=p`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${a.name}</span>
          <span class="badge ${e.result.camera_attached?"badge-ok":"badge-soft"}">
            ${h}
          </span>
          ${g>0?p`
                <span class="badge badge-ok">
                  📷
                  ${(r.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(g))}
                </span>
              `:f}
        </div>
        <div class="ai-md">${ut(m)}</div>
      </div>
    `}return p`
    <div class="panel-card ai-panel" style="margin-top: 12px;">
      <div class="ai-panel-head">
        <div class="panel-title" style="margin-bottom: 0;">
          ✨ ${r.ai_title} · ${a.name}
        </div>
        <span class="badge badge-soft">${r.ai_readonly_badge||"Read-Only"}</span>
      </div>
      ${c.length>0?p`
            <div class="ai-chips-row">
              ${c.map(h=>p`
                  <button
                    type="button"
                    class="ai-chip ${e.focus.trim()===h.text.trim()?"active":""}"
                    data-ai-chip=${h.id}
                    @click=${()=>i.onSelectAiPrompt(h.text)}
                  >
                    ${h.label}
                  </button>
                `)}
            </div>
          `:f}
      <form
        class="ai-input-row"
        id="form-ai-check"
        @submit=${h=>{h.preventDefault(),i.onRunAiCheck()}}
      >
        <input
          id="in-ai-focus"
          class="search-input"
          style="margin-bottom: 0; flex: 1;"
          type="text"
          aria-label=${r.ai_focus_placeholder}
          placeholder=${r.ai_focus_placeholder}
          .value=${e.focus}
          @input=${h=>{let g=h.target;g&&i.onAiFocusInput(g.value)}}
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
            ${s.map(h=>{let g=r.ai_sources?.[h]||h;return p`
                <label class="ai-source-option">
                  <input
                    type="checkbox"
                    data-ai-section=${h}
                    .checked=${n.has(h)}
                    @change=${()=>i.onToggleAiSection(h)}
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
          @change=${h=>{let g=h.target;g?.files&&g.files.length>0&&(i.onAddAiPhotos(g.files),g.value="")}}
        />
        <button
          type="button"
          class="ai-tool-btn"
          id="btn-ai-photo"
          title=${r.ai_photo_btn_title||""}
          ?disabled=${u||e.busy}
          @click=${h=>{h.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
        >
          📷 ${r.ai_photo_btn||"Photo"}${e.photos.length>0?` (${e.photos.length}/${3})`:""}
        </button>
      </div>
      ${e.photos.length>0?p`
            <div class="ai-photo-strip">
              ${e.photos.map(h=>p`
                  <div class="ai-photo-thumb" data-photo-id=${h.id}>
                    <img src=${h.previewUrl} alt=${h.name} />
                    <button
                      type="button"
                      class="ai-photo-remove"
                      ?disabled=${e.busy}
                      aria-label=${r.ai_photo_remove||"Remove photo"}
                      @click=${()=>i.onRemoveAiPhoto(h.id)}
                    >
                      ×
                    </button>
                  </div>
                `)}
            </div>
          `:f}
      ${d}
    </div>
  `}function Rr({loc:a,zoneId:e,symptomId:t,docsUrl:r,activeCtx:i,live:s,aiState:o,callbacks:n}){let c=a.ui,l=a.decimal_sep||".",u=Array.isArray(a.triage_zones)?a.triage_zones:[],d=u.find(v=>v.id===e)||u[0];if(!d)return{template:f,zoneId:e,symptomId:t};let h=Array.isArray(d.symptoms)?d.symptoms:[],g=h.find(v=>v.id===t)||h[0];return g?{template:p`
    <div class="section-block">
      <div class="step-label">${c.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${ke(Tr(d.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${u.map(v=>p`
              <button
                type="button"
                class="pill ${v.id===d.id?"active":""}"
                aria-pressed=${v.id===d.id?"true":"false"}
                data-zone=${v.id}
                @click=${()=>n.onSelectZone(v.id,v.symptoms[0]?.id??"")}
              >
                ${v.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${c.diag_step2}</div>
      <div class="pill-row">
        ${h.map(v=>p`
            <button
              type="button"
              class="pill pill-sub ${v.id===g.id?"active":""}"
              aria-pressed=${v.id===g.id?"true":"false"}
              data-symptom=${v.id}
              @click=${()=>n.onSelectSymptom(v.id)}
            >
              ${v.label}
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
            ${ke(Ar(g.id))}
            <div class="symptom-svg-caption">${c.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${c.diag_why}:</strong> ${g.why}
            </p>
            <div class="result-subhead">${c.diag_check}</div>
            <div data-live-slot="diag-live">
              ${mr(i,s,g.id,c,l)}
            </div>
            <ul class="clean-list">
              ${g.check.map(v=>p`<li>${v}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${c.diag_action}</div>
        <p class="result-text">${g.action}</p>
        ${g.confused?p`
              <p class="result-text">
                <strong>${c.diag_confused}:</strong> ${g.confused}
              </p>
            `:f}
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
      ${Ui(i,o,g,c,n)}
    </div>
  `,zoneId:d.id,symptomId:g.id}:{template:f,zoneId:d.id,symptomId:""}}function Er(a){return a==="variable"?"badge-ok":a==="stepped"||a==="on_off"?"badge-info":a==="passive"?"badge-accent":"badge-soft"}function Ki(a){return a==="P0"?"badge-danger":a==="P1"?"badge-warn":a==="P2"?"badge-info":"badge-soft"}function Bi(a){return a==="core"?"imp-core":a==="high"?"imp-high":a==="situational"?"imp-situational":a==="not_needed"?"imp-not-needed":"imp-optional"}function Gi(a){return a==="full"?"badge-ok":a==="precision"?"badge-info":a==="starter"?"badge-accent":"badge-soft"}function Pr({loc:a,lang:e,reports:t,recipesUrl:r,docsUrl:i,reportStateByEntity:s,callbacks:o}){let n=a.ui,c=a.decimal_sep||".",l=Array.isArray(t)?t:[],u=l.length>1,d=Array.isArray(a.chapters)&&a.chapters[0]?.file||"00-planning-and-setup-basics.md",h=n.setup_tiers||{},g=[{code:"T0",tier:"none",label:h.none||"Not configured"},{code:"T1",tier:"passive",label:h.passive||"Monitor only"},{code:"T2",tier:"on_off",label:h.on_off||"On / Off"},{code:"T3",tier:"stepped",label:h.stepped||"Stepped"},{code:"T4",tier:"variable",label:h.variable||"Variable / Loop"}];return p`
    <div class="section-block">
      ${u?p`<div class="panel-title">${n.setup_title}</div>`:f}
      <div class="tier-legend" aria-label=${n.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${n.setup_legend_title||"Control tiers:"}
        </span>
        ${g.map(m=>p`
            <span class="tier-legend-item">
              <span class="badge ${Er(m.tier)}">${m.code}</span>
              ${m.label}
            </span>
          `)}
      </div>

      ${l.map((m,v)=>{let w=m.i18n?.[e]||m.i18n?.en||m,k=Array.isArray(w.capabilities)?w.capabilities:[],E=Array.isArray(w.recommendations)?w.recommendations:[],T=_(Number(m.observed_hours||0),c,1),C=_(Number(m.observed_hours||0),c,0),D=_(Number(m.warmup_hours||72),c,0),L;E.length>0?L=p`<span class="badge badge-warn">
            ${n.setup_status_recs.replace("{count}",String(E.length))}
          </span>`:m.warmup_complete?L=p`<span class="badge badge-ok">${n.setup_status_ok}</span>`:L=p`<span class="badge badge-soft">
            ${n.setup_status_warmup.replace("{observed}",T).replace("{warmup}",D)}
          </span>`;let Z=u?m.growbox:n.setup_title,M=m.status_entity_id||"",$=M&&s[M]||{scope:"current",busy:!1,statusText:"",statusKind:""};return p`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${Z}</div>
              <div class="setup-header-badges">
                ${w.setup_stage_label?p`<span class="badge ${Gi(m.setup_stage)}">
                      ${w.setup_stage_label}
                    </span>`:f}
                ${L}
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
                  ${k.map(y=>{let z=!!(y.tier&&y.tier!=="none"),b=y.importance==="not_needed"&&!z,K=y.tier_code?`${y.tier_code} \xB7 `:"",F=f;if(y.advisor_status==="bottleneck"&&y.recommendation_code){let B=`rec-${v}-${y.recommendation_code}`;F=p`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${B}
                        @click=${()=>o.onScrollToRecommendation(B)}
                      >
                        ${n.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else y.advisor_status==="room_ok"&&y.advisor_status_label?F=p`<span class="setup-row-status setup-row-ok">
                        ${y.advisor_status_label}
                      </span>`:y.advisor_status==="not_needed"&&y.advisor_status_label&&(F=p`<span class="hint">
                        ${y.advisor_status_label}
                      </span>`);return p`
                      <tr class=${z?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${Bi(y.importance)}">
                          ${y.importance_label||"\u2014"}
                        </td>
                        <td><strong>${y.label||y.subsystem||""}</strong></td>
                        <td>
                          ${b?p`<span class="badge badge-soft">
                                ${y.importance_label||"\u2014"}
                              </span>`:p`<span class="badge ${Er(y.tier)}">
                                ${`${K}${y.tier_label||y.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${y.detail||F!==f?p`${y.detail||""}${F}`:p`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${E.length>0?p`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${n.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${E.map(y=>p`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${v}-${y.code||""}`}
                          >
                            <span class="badge ${Ki(y.priority)}">
                              ${y.priority||""}
                            </span>
                            <div>
                              <strong>${y.title||""}:</strong>
                              <span>${y.reason||""}</span>
                            </div>
                          </li>
                        `)}
                    </ul>
                  </div>
                `:f}

            ${m.warmup_complete?E.length===0?p`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${n.setup_all_good.replace("{observed}",C)}
                      </span>
                    </div>
                  `:f:p`
                  <div class="checklist-box">
                    <span class="hint">
                      ${n.setup_warmup_note.replace("{observed}",T).replaceAll("{warmup}",D)}
                    </span>
                  </div>
                `}

            ${M?p`
                  <div class="setup-download-bar">
                    <div class="panel-title" style="margin-bottom: 8px;">
                      ⬇ ${n.setup_report_title||"Download grow report"}
                    </div>
                    <div class="setup-download-controls">
                      <select
                        class="setup-download-select kc-select"
                        data-setup-report-scope=${M}
                        aria-label=${n.setup_report_scope_label||"Run scope"}
                        ?disabled=${$.busy}
                        .value=${$.scope}
                        @change=${y=>{let b=y.target?.value;(b==="current"||b==="latest"||b==="all")&&o.onChangeReportScope(M,b)}}
                      >
                        <option
                          value="current"
                          ?selected=${$.scope==="current"}
                        >
                          ${n.setup_report_scope_current||"Current run (interim)"}
                        </option>
                        <option
                          value="latest"
                          ?selected=${$.scope==="latest"}
                        >
                          ${n.setup_report_scope_latest||"Latest finished"}
                        </option>
                        <option value="all" ?selected=${$.scope==="all"}>
                          ${n.setup_report_scope_all||"All runs"}
                        </option>
                      </select>
                      ${["markdown","json","csv"].map(y=>{let z=y==="markdown"?"Markdown":y==="json"?"JSON":"CSV";return p`
                          <button
                            type="button"
                            class="mini-btn"
                            data-setup-report-format=${y}
                            data-setup-report-entity=${M}
                            data-setup-report-name=${m.growbox}
                            ?disabled=${$.busy}
                            @click=${()=>o.onDownloadReport(M,m.growbox,y)}
                          >
                            ⬇ ${z}
                          </button>
                        `})}
                    </div>
                    ${$.statusText?p`<div
                          class="setup-download-status ${$.statusKind}"
                          role="status"
                        >
                          ${$.statusText}
                        </div>`:f}
                  </div>
                `:f}
          </div>
        `})}

      <div class="result-footer">
        ${/^https?:\/\//i.test(r)?p`<a
              class="link-btn"
              href=${r}
              target="_blank"
              rel="noopener noreferrer"
              >${n.setup_recipes_link} ↗</a
            >`:f}
        <a
          class="link-btn"
          href=${i(d)}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function jr({loc:a,lang:e,config:t,genetics:r,phaseMetric:i,phases:s,substrates:o,activeCtx:n,live:c,liveEntries:l,allLiveZones:u,callbacks:d}){let h=a.ui,g=a.decimal_sep||".",m=n?.phase||t.active_phase||null,v=t.active_substrate||null,w=Array.isArray(t.active_entries)?t.active_entries:null,k=!!(w&&w.length>=2),E=w?w.filter(b=>Array.isArray(b.deviations)&&b.deviations.length>0):[],T=r==="autoflower",C=Number(t.autoflower_hours_on)||18,D=Math.max(0,Math.round((24-C)*10)/10),L=`${_(C,g)}/${_(D,g)}`,Z=h.targets_genetics_auto.replace("{sched}",L),M=s.some(b=>!!b.akf_rh_cap_active),$=[{key:"vpd",label:h.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:h.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:h.chart_metric_rh||"RH %"},{key:"dli",label:h.chart_metric_dli||"DLI"}],y=xr({phases:s,metric:i,lang:e,sep:g,activePhase:m,activeEntries:w,live:c,liveEntries:l,t:h}),z=kr({substrates:o,lang:e,sep:g,activeSub:v,activeEntries:w,liveZones:u.length?u:c?.zones||[],t:h});return p`
    <div class="section-block">
      <div data-live-slot="targets-bar">
        ${fr(n,c,h,g)}
      </div>

      ${E.length>0?p`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${h.deviations_title}
              </div>
              ${E.map(b=>p`
                  <div class="deviation-group">
                    <div class="deviation-tent">${b.name}</div>
                    <ul class="clean-list">
                      ${(b.deviations||[]).map(K=>{let F=K.i18n?.[e]||K.i18n?.en||{};return p`
                          <li>
                            <strong>${F.label||""}:</strong>
                            <code>${F.configured||""}</code>
                            <span class="hint">
                              (${h.deviations_rec} ${F.recommended||""} ·
                              ${F.source||""})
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
          ${h.chart_phase_title||h.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${$.map(b=>p`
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
      <div data-chart-slot="phase-profile">${ut(y)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${h.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${T?"":"active"}"
            aria-pressed=${T?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>d.onSelectGenetics("photoperiod")}
          >
            ${h.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${T?"active":""}"
            aria-pressed=${T?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>d.onSelectGenetics("autoflower")}
          >
            ${Z}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${h.col_phase}</th>
              <th>${h.col_light}</th>
              <th>${h.col_temp}</th>
              <th>${h.col_rh}</th>
              <th>${h.col_vpd}</th>
              <th>${h.col_dli}</th>
              <th>${h.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${s.map(b=>{let K=w?w.filter(W=>W.phase===b.phase).map(W=>W.name):[],F=w?K.length>0:b.phase===m,B=k&&K.length>0?`${h.active_badge} \xB7 ${K.join(", ")}`:h.active_badge,et=b.names?.[e]||b.names?.en||b.phase,st=b.photoperiod_h===0?"0/24":T?L:`${_(b.photoperiod_h,g)}/${_(24-b.photoperiod_h,g)}`,V=`${_(b.day_temp_c[0],g)}\u2013${_(b.day_temp_c[1],g)}\xB0 / ${_(b.night_temp_c[0],g)}\u2013${_(b.night_temp_c[1],g)}\xB0`,x=`${_(b.target_rh_pct[0],g)}\u2013${_(b.target_rh_pct[1],g)}%${b.akf_rh_cap_active?"*":""}`,A=b.leaf_vpd_kpa?`${_(b.leaf_vpd_kpa[0],g,2)}\u2013${_(b.leaf_vpd_kpa[1],g,2)}`:"\u2014",P=b.dli_mol_m2_d?`${_(b.dli_mol_m2_d[0],g)}\u2013${_(b.dli_mol_m2_d[1],g)}`:"\u2014",j=T?b.ppfd_auto||b.ppfd_18h:b.ppfd_12h||b.ppfd_18h,Y=j?`${j[0]}\u2013${j[1]}`:"\u2014";return p`
                <tr class=${F?"row-active":""}>
                  <td>
                    <strong>${et}</strong>
                    ${F?p` <span class="badge badge-ok">${B}</span>`:f}
                  </td>
                  <td><code>${st}</code></td>
                  <td>${V}</td>
                  <td>${x}</td>
                  <td>${A}</td>
                  <td>${P}</td>
                  <td>${Y}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${M?p`<div class="hint" style="margin-top: 6px;">${h.targets_akf_note}</div>`:f}

      <div class="panel-title" style="margin-top: 16px;">${h.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${ut(z)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${h.col_sub}</th>
              <th>${h.col_vwc}</th>
              <th>${h.col_pulse}</th>
              <th>${h.col_ph}</th>
              <th>${h.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${o.map(b=>{let K=w?w.filter(P=>Array.isArray(P.substrates)&&P.substrates.includes(b.substrate)).map(P=>P.name):[],F=w?K.length>0:b.substrate===v,B=k&&K.length>0?`${h.active_badge} \xB7 ${K.join(", ")}`:h.active_badge,et=b.names?.[e]||b.names?.en||b.substrate,st=b.i18n?.[e]||b.i18n?.en||{},V=st.ec_veg||"",x=st.ec_flower||"",A=V===x?V:`${V} / ${x}`;return p`
                <tr class=${F?"row-active":""}>
                  <td>
                    <strong>${et}</strong>
                    ${F?p` <span class="badge badge-ok">${B}</span>`:f}
                  </td>
                  <td>
                    ${_(b.veg_vwc_pct[0],g)}–${_(b.veg_vwc_pct[1],g)}% /
                    ${_(b.flower_vwc_pct[0],g)}–${_(b.flower_vwc_pct[1],g)}%
                  </td>
                  <td>${b.pulse_seconds}s / ${b.soak_minutes}m</td>
                  <td><code>${st.ph_range||""}</code></td>
                  <td><code>${A}</code></td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${h.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${h.drying_checklist_note}</div>
        <ul class="clean-list">
          ${h.drying_checklist_items.map(b=>p`<li>${b}</li>`)}
        </ul>
      </div>
    </div>
  `}var Ir="https://github.com/manndreas/kraut-control/blob/main/docs/guide",Wi="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",qi="/kraut_control_static/field_guide_locale",Vi=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",$t=new Map,Le=new Map,Dr="kraut_control_field_guide_state_v1",Fr=["diagnostics","calculators","targets","chapters","setup"];function Ce(a){return a.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var Me=class extends H{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._restoredTabFromSession=!1;this._aiStateByTent={};this._reportStateByEntity={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._hydrateSeq=0;this._failedLocaleKeys=new Set;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._handbookMode="chapters",this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._reportRev=0,this._restoreSessionState()}static{this.styles=[J,Mt,mt,lt,_r]}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_handbookMode:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0},_reportRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_sessionStorageKey(){let t=String(this._rawConfig.growbox||"").trim();return t?`${Dr}:${Ce(t)}`:Dr}_restoreSessionState(){try{let r=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(this._sessionStorageKey());if(!r)return;let i=JSON.parse(r);if(!i||typeof i!="object")return;if(typeof i.tab=="string"&&Fr.includes(i.tab)&&(this._tab=i.tab,this._restoredTabFromSession=!0),(i.handbookMode==="chapters"||i.handbookMode==="glossary")&&(this._handbookMode=i.handbookMode),typeof i.selectedTentIdx=="number"&&Number.isInteger(i.selectedTentIdx)&&i.selectedTentIdx>=0&&(this._selectedTentIdx=i.selectedTentIdx),typeof i.zoneId=="string"&&i.zoneId&&(this._zoneId=i.zoneId),typeof i.symptomId=="string"&&i.symptomId&&(this._symptomId=i.symptomId),typeof i.search=="string"&&(this._search=i.search),i.langManual&&typeof i.lang=="string"&&i.lang&&(this._lang=i.lang,this._langManual=!0),i.geneticsManual&&(i.genetics==="photoperiod"||i.genetics==="autoflower")&&(this._genetics=i.genetics,this._geneticsManual=!0),(i.dliMode==="ppfd_to_dli"||i.dliMode==="dli_to_ppfd")&&(this._dliMode=i.dliMode),(i.phaseChartMetric==="vpd"||i.phaseChartMetric==="temp"||i.phaseChartMetric==="rh"||i.phaseChartMetric==="dli")&&(this._phaseChartMetric=i.phaseChartMetric),typeof i.calcDirty=="boolean"&&(this._calcDirty=i.calcDirty),this._calcDirty){let s=o=>{let n=i[o];return typeof n=="number"&&Number.isFinite(n)?n:null};this._ppfd=s("_ppfd")??this._ppfd,this._targetDli=s("_targetDli")??this._targetDli,this._hours=s("_hours")??this._hours,this._airTemp=s("_airTemp")??this._airTemp,this._rh=s("_rh")??this._rh,this._leafOffset=s("_leafOffset")??this._leafOffset,this._nightTemp=s("_nightTemp")??this._nightTemp,this._roomTemp=s("_roomTemp")??this._roomTemp,this._roomRh=s("_roomRh")??this._roomRh,this._ecVal=s("_ecVal")??this._ecVal,this._tapEc=s("_tapEc")??this._tapEc,this._baseEc=s("_baseEc")??this._baseEc,this._mixLiters=s("_mixLiters")??this._mixLiters}if(i.aiStateByTent&&typeof i.aiStateByTent=="object"){for(let[s,o]of Object.entries(i.aiStateByTent))if(o&&typeof o=="object"){let n=o;this._aiStateByTent[s]={focus:typeof n.focus=="string"?n.focus:"",busy:!1,result:n.result??null,error:typeof n.error=="string"?n.error:null,selectedSections:Array.isArray(n.selectedSections)?n.selectedSections.filter(c=>typeof c=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let t=typeof window<"u"?window.sessionStorage:null;if(!t?.setItem)return;let r={};for(let[s,o]of Object.entries(this._aiStateByTent))r[s]={focus:o.focus||"",result:o.result??null,error:o.error??null,selectedSections:o.selectedSections?[...o.selectedSections]:null};let i={tab:this._tab,handbookMode:this._handbookMode,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:r,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};t.setItem(this._sessionStorageKey(),JSON.stringify(i))}catch{}}_aiState(t){let r=t?.entry_id||t?.name||"default";return this._aiStateByTent[r]||(this._aiStateByTent[r]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[r]}_availableAiSections(t){return Array.isArray(t.ai_sections)&&t.ai_sections.length>0?t.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(t,r){let i=this._aiState(t),s=this._availableAiSections(t),o=new Set(i.selectedSections!==null?i.selectedSections:s);o.has(r)?o.delete(r):o.add(r);let n=s.filter(c=>o.has(c));i.selectedSections=n.length===s.length?null:n,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(t,r){let i=this._aiState(t),s=Math.max(0,3-i.photos.length);if(s===0)return;let o=Array.from(r).slice(0,s),n=this._localeData()?.ui;for(let c of o){if(i.photos.length>=3)break;try{let l=await dr(c);if(i.photos.length>=3)break;i.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:c.name||"photo.jpg",previewUrl:l.previewUrl,base64:l.base64,mimeType:l.mimeType}),i.error=null}catch(l){let u=O(l);i.error=`${n?.ai_photo_error||"Could not attach photo:"} ${u}`}}this._aiRev+=1}_removeAiPhoto(t,r){let i=this._aiState(t);i.busy||(i.photos=i.photos.filter(s=>s.id!==r),this._aiRev+=1)}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(t=>String(t).trim().toLowerCase()):["en","de"]}_normalizeLang(t){let r=this._availableLocales(),i=String(t||"en").trim().toLowerCase().replace("_","-").split("-")[0];return r.includes(i)?i:r[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||qi).replace(/\/+$/,"")}_localeCacheKey(t){return`${this._localeBaseUrl()}|${t}`}_localeData(){return $t.get(this._localeCacheKey(this._lang))||(this._loadedLang?$t.get(this._localeCacheKey(this._loadedLang)):null)||$t.get(this._localeCacheKey("en"))||null}_ensureLocale(t,r=!1){let i=this._localeCacheKey(t);if($t.has(i)){this._loadedLang=t,this._localeError=null,this._failedLocaleKeys.delete(i);return}if(!r&&this._failedLocaleKeys.has(i))return;this._failedLocaleKeys.delete(i);let s=Le.get(i);if(!s){let o=this._localeBaseUrl(),n=async c=>{let l=`${o}/${encodeURIComponent(c)}.json${Vi}`,u=await fetch(l);if(!u.ok)throw new Error(`HTTP ${u.status} (${c}.json)`);return await u.json()};s=(async()=>{try{let c=await n(t);return $t.set(i,c),c}catch(c){if(t!=="en"){let l=await n("en");return $t.set(this._localeCacheKey("en"),l),l}throw c}finally{Le.delete(i)}})(),Le.set(i,s)}s.then(()=>{this._localeError=null,this._failedLocaleKeys.delete(i),this._lang===t&&(this._loadedLang=$t.has(i)?t:"en"),this.requestUpdate()}).catch(o=>{this._failedLocaleKeys.add(i),this._localeError=O(o),this.requestUpdate()})}_needsConfigHydration(t){let r=Array.isArray(t.tent_contexts)&&t.tent_contexts.length>0,i=Array.isArray(t.phases)&&t.phases.length>0;return!r&&!i}_applyEffectiveConfig(t){if(this._config=t,!this._langManual&&t.language&&(this._lang=this._normalizeLang(t.language)),t.initial_tab&&Fr.includes(t.initial_tab)&&t.initial_tab===this._rawConfig.initial_tab&&(!this._restoredTabFromSession||t.initial_tab!=="diagnostics")&&(this._tab=t.initial_tab),typeof t.growbox=="string"&&t.growbox.trim()){let i=Ce(t.growbox),o=this._tentContexts().findIndex(n=>n.entry_id===t.growbox||Ce(n.name||"")===i);o>=0&&(this._selectedTentIdx=o)}let r=this._activeTent();if(!this._geneticsManual){let i=r?.genetics||t.active_genetics;i&&(this._genetics=i==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrated)return;let t=++this._hydrateSeq;this._hydrating=!0;try{let r={type:"kraut_control/field_guide_config"},i=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof i=="string"&&i.trim()&&(r.language=i.trim()),this._rawConfig.growbox&&(r.growbox=this._rawConfig.growbox);let s=await this._hass.callWS(r);if(t!==this._hydrateSeq)return;if(this._hydrated=!0,s&&typeof s=="object"){let o={...s,...this._rawConfig,phases:this._rawConfig.phases??s.phases,substrates:this._rawConfig.substrates??s.substrates,tent_contexts:this._rawConfig.tent_contexts??s.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??s.setup_advisor,active_entries:this._rawConfig.active_entries??s.active_entries,live_telemetry:this._rawConfig.live_telemetry??s.live_telemetry};this._applyEffectiveConfig(o),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{if(t!==this._hydrateSeq)return;this._hydrated=!0}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}setConfig(t){let r=String(this._rawConfig.growbox||"").trim();this._rawConfig=t||{},String(this._rawConfig.growbox||"").trim()!==r&&(this._restoredTabFromSession=!1,this._restoreSessionState()),this._hydrateSeq+=1,this._hydrating=!1,this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(t){if(!t?.states)return"";let r=[];for(let i of this._tentContexts()){let s=i.entities;if(!s)continue;let o=[s.status,s.phase,s.temp,s.rh,s.vpd,s.dp_spread,s.condensation_risk,s.dli,s.ppfd,s.drying_eq,s.room_temp,s.room_rh];for(let n of s.zones||[])o.push(n.vwc,n.ec,n.ph,n.water_temp);for(let n of s.jars||[])o.push(n.rh);for(let n of o){if(!n)continue;let c=t.states[n],l=n===s.status?String(c?.attributes?.is_lights_on??""):"";r.push(`${n}=${c?.state??""}:${l}`)}}return r.join("|")}set hass(t){if(this._hass=t,!this._hydrated&&t&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&t){let i=t.locale?.language||t.language;if(i){let s=this._normalizeLang(i);if(s!==this._lang){this._lang=s,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(t);return}}}let r=this._computeLiveSignature(t);r!==this._lastLiveSig&&(this._lastLiveSig=r,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let t=this._tentContexts();if(!t.length)return null;let r=this._selectedTentIdx>=t.length||this._selectedTentIdx<0?0:this._selectedTentIdx;return t[r]}_readLive(t){return gr(t,this._hass)}_docsUrl(t){let i=this._localeData()?.docs_lang||this._lang,s=String(this._config.docs_base_url||Ir).replace(/\/+$/,"");return`${/^https?:\/\//i.test(s)?s:Ir}/${i}/${t}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:or}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:nr}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(t=>({name:t.name,phase:t.phase,live:this._readLive(t)}))}_allLiveZones(){let t=this._tentContexts(),r=t.length>=2,i=[];for(let s of t){let o=this._readLive(s);for(let n of o?.zones||[])i.push({...n,label:r&&s.name?`${s.name} \xB7 ${n.name}`:n.name})}return i}_hasReadableLiveValues(t){let r=t?this._readLive(t):null,i=this._config.live_telemetry||{};return[r?.temp??i.air_temp_c,r?.rh??i.rh_pct,r?.ppfd??i.ppfd,r?.roomTemp??i.room_temp_c,r?.roomRh??i.room_rh_pct].some(o=>typeof o=="number"&&Number.isFinite(o))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){return this._hasSetupAdvisor()?["diagnostics","calculators","targets","setup","chapters"]:["diagnostics","calculators","targets","chapters"]}_reportState(t){return this._reportStateByEntity[t]||(this._reportStateByEntity[t]={scope:"current",busy:!1,statusText:"",statusKind:""}),this._reportStateByEntity[t]}_syncLiveIntoCalculators(){let t=this._activeTent(),r=t?this._readLive(t):null,i=this._config.live_telemetry||{},s=(c,l,u,d)=>{let h=Math.round(c/d)*d;return Math.min(u,Math.max(l,Number(h.toFixed(2))))},o=!1,n=(c,l,u,d,h,g)=>{if(typeof l!="number"||!Number.isFinite(l))return;let m=s(l,u,d,h);c!==m&&(g(m),o=!0)};return n(this._airTemp,r?.temp??i.air_temp_c,14,34,.5,c=>{this._airTemp=c}),n(this._rh,r?.rh??i.rh_pct,30,85,1,c=>{this._rh=c}),n(this._leafOffset,r?.leafOffset??i.leaf_offset_c,-3,1,.5,c=>{this._leafOffset=c}),n(this._ppfd,r?.ppfd??i.ppfd,100,1400,10,c=>{this._ppfd=c}),n(this._hours,r?.hoursOn??i.hours_on,6,24,1,c=>{this._hours=c}),n(this._roomTemp,r?.roomTemp??i.room_temp_c,12,30,.5,c=>{this._roomTemp=c}),n(this._roomRh,r?.roomRh??i.room_rh_pct,25,85,1,c=>{this._roomRh=c}),o}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(t,r){switch(t){case"ppfd":this._ppfd=r;break;case"targetDli":this._targetDli=r;break;case"hours":this._hours=r;break;case"airTemp":this._airTemp=r;break;case"rh":this._rh=r;break;case"leafOffset":this._leafOffset=r;break;case"nightTemp":this._nightTemp=r;break;case"roomTemp":this._roomTemp=r;break;case"roomRh":this._roomRh=r;break;case"ecVal":this._ecVal=r;break;case"tapEc":this._tapEc=r;break;case"baseEc":this._baseEc=r;break;case"mixLiters":this._mixLiters=r;break}this._calcDirty=!0,this._persistSessionState()}async _downloadSetupReport(t,r,i){if(!t||!this._hass)return;let s=this._reportState(t);if(s.busy)return;let o=this._localeData()?.ui;s.busy=!0,s.statusText=o?.setup_report_busy||"Preparing report\u2026",s.statusKind="",this._reportRev+=1;try{let n=await Ot(this._hass,{entityId:t,growboxName:r||"Growbox",runSelection:s.scope||"current",format:i}),c=(o?.setup_report_done||"Downloaded {filename}").replace("{filename}",n.filename);s.statusText="",s.statusKind="",X(c,{host:this,kind:"success"})}catch(n){let c=O(n);s.statusText=`${o?.setup_report_error||"Download failed:"} ${c}`,s.statusKind="is-error"}finally{s.busy=!1,this._reportRev+=1}}async _runAiCheck(){let t=this._activeTent();if(!t||!t.entities?.status||!this._hass)return;let r=this._aiState(t);if(r.busy)return;let i=[...r.photos],s=new Set(i.map(o=>o.id));r.busy=!0,r.error=null,this._aiRev+=1;try{let o=[];for(let l of i){let u=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:l.base64});u?.media_content_id&&o.push({media_content_id:u.media_content_id,media_content_type:u.media_content_type||l.mimeType})}let n={};if(r.focus.trim()&&(n.focus=r.focus.trim()),r.selectedSections!==null){let l=this._availableAiSections(t),u=new Set(r.selectedSections),d=l.filter(h=>u.has(h));n.include_sections=d,n.include_statistics=d.includes("statistics"),l.includes("camera")&&(n.include_camera=d.includes("camera"))}o.length>0&&(n.attachments=o);let c=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:t.entities.status},service_data:n,return_response:!0});r.result=c?.response||c||null,r.photos=r.photos.filter(l=>!s.has(l.id))}catch(o){r.error=O(o)}finally{r.busy=!1,this._persistSessionState(),this._aiRev+=1}}_onTabKeydown(t){let i=t.currentTarget?.getAttribute("data-tab");if(!i)return;let s=this._tabKeys(),o=s.indexOf(i);if(o<0)return;let n=-1;if(t.key==="ArrowRight"?n=(o+1)%s.length:t.key==="ArrowLeft"?n=(o-1+s.length)%s.length:t.key==="Home"?n=0:t.key==="End"&&(n=s.length-1),n<0)return;t.preventDefault();let c=s[n];this._tab=c,this._persistSessionState(),this.updateComplete.then(()=>{let l=this.shadowRoot?.getElementById(`tab-${c}`);l instanceof HTMLElement&&l.focus()})}_onTentSelectChange(t){let r=t.target;if(!r)return;let i=Number(r.value);if(!Number.isInteger(i)||i<0)return;this._selectedTentIdx=i,this._calcDirty=!1;let s=this._activeTent();!this._geneticsManual&&s?.genetics&&(this._genetics=s.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}willUpdate(){let t=this._tentContexts();t.length>0&&(this._selectedTentIdx>=t.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0);let r=this._localeData();if(!r){this._ensureLocale(this._lang);return}let i=r.triage_zones||[];if(i.length>0){let s=i.find(n=>n.id===this._zoneId)||i[0];s.id!==this._zoneId&&(this._zoneId=s.id);let o=s.symptoms||[];o.length>0&&!o.some(n=>n.id===this._symptomId)&&(this._symptomId=o[0].id)}this._tab==="calculators"&&!this._calcDirty&&this._syncLiveIntoCalculators()}render(){this._liveTick,this._aiRev,this._reportRev;let t=this._localeData();if(!t)return this._localeError?p`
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
        `:p`<ha-card><div class="hint">Loading Kraut Field Guide…</div></ha-card>`;let r=this._lang,i=t.ui,s=this._tabKeys(),o=s.includes(this._tab)?this._tab:"diagnostics",n=this._activeTent(),c=this._readLive(n),l=f;o==="diagnostics"?l=Rr({loc:t,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:h=>this._docsUrl(h),activeCtx:n,live:c,aiState:n?this._aiState(n):null,callbacks:{onSelectZone:(h,g)=>{this._zoneId=h,this._symptomId=g,this._persistSessionState()},onSelectSymptom:h=>{this._symptomId=h,this._persistSessionState()},onAiFocusInput:h=>{let g=this._activeTent();g&&(this._aiState(g).focus=h,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:h=>{let g=this._activeTent();g&&(this._aiState(g).focus=h,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let m=this.shadowRoot?.getElementById("in-ai-focus");m&&typeof m.focus=="function"&&m.focus()}))},onToggleAiSection:h=>{let g=this._activeTent();g&&this._toggleAiSection(g,h)},onAddAiPhotos:h=>{let g=this._activeTent();g&&this._addAiPhotos(g,h)},onRemoveAiPhoto:h=>{let g=this._activeTent();g&&this._removeAiPhoto(g,h)},onRunAiCheck:()=>{this._runAiCheck()}}}).template:o==="calculators"?l=Sr({loc:t,inputs:this._calcInputs(),activeCtx:n,hasLive:this._hasReadableLiveValues(n),calcDirty:this._calcDirty,live:c,callbacks:{onSliderInput:(d,h)=>this._setCalcSliderValue(d,h),onSelectDliMode:d=>{this._dliMode=d,this._persistSessionState()},onSelectHoursPreset:d=>{this._hours=d,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}}):o==="targets"?l=jr({loc:t,lang:r,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:n,live:c,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:d=>{this._phaseChartMetric=d,this._persistSessionState()},onSelectGenetics:d=>{this._genetics=d,this._geneticsManual=!0,this._persistSessionState()}}}):o==="setup"?l=Pr({loc:t,lang:r,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||Wi,docsUrl:d=>this._docsUrl(d),reportStateByEntity:this._reportStateByEntity,callbacks:{onScrollToRecommendation:d=>{this.shadowRoot?.getElementById(d)?.scrollIntoView?.({behavior:"smooth",block:"center"})},onChangeReportScope:(d,h)=>{this._reportState(d).scope=h,this._reportRev+=1},onDownloadReport:(d,h,g)=>{this._downloadSetupReport(d,h,g)}}}):l=Lr({loc:t,handbookMode:this._handbookMode,search:this._search,docsUrl:d=>this._docsUrl(d),callbacks:{onSelectHandbookMode:d=>{this._handbookMode=d,this._persistSessionState()},onSearchInput:d=>{this._search=d,this._persistSessionState()}}});let u=this._tentContexts();return p`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${i.title}</div>
            <div class="subtitle">${i.subtitle}</div>
          </div>
          <div class="header-controls">
            ${u.length>=2?p`
                  <select
                    id="sel-tent"
                    class="tent-select kc-select"
                    aria-label=${i.tent_selector_label}
                    .value=${String(this._selectedTentIdx)}
                    @change=${this._onTentSelectChange}
                  >
                    ${u.map((d,h)=>p`
                        <option
                          value=${h}
                          ?selected=${h===this._selectedTentIdx}
                        >
                          ${d.name}
                        </option>
                      `)}
                  </select>
                `:f}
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
          ${s.map(d=>{let h=o===d;return p`
              <button
                type="button"
                class="tab-btn ${h?"active":""}"
                id=${`tab-${d}`}
                role="tab"
                aria-selected=${h?"true":"false"}
                aria-controls=${`panel-${d}`}
                tabindex=${h?"0":"-1"}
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
    `}};U("kraut-control-field-guide-card",Me);Q({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var Te=class extends H{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[J,N`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .pt-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .pt-heading {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .pt-tent-badge {
        display: inline-block;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .pt-summary {
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
        margin-bottom: 8px;
      }
      .pt-targets {
        display: inline-block;
        padding: 2px 7px;
        border-radius: var(--kc-radius-s);
        font-family: var(--code-font-family, monospace);
        font-size: var(--kc-font-s);
        background: var(--kc-surface-subtle);
      }
      .pt-deviations {
        margin: 8px 0 10px;
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 8%,
          transparent
        );
        font-size: var(--kc-font-s);
        line-height: var(--kc-lh-normal);
      }
      .pt-list {
        margin: 6px 0 10px;
        padding-left: 18px;
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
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
        border-top: 1px solid var(--kc-divider);
        font-size: var(--kc-font-s);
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
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
      .pt-error {
        font-size: var(--kc-font-m);
        color: var(--error-color, #d9534f);
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||i,n=this._data?.status_entity_id||"",c=o&&s?s[o]?.state??"":"",l=n&&s?String(s[n]?.attributes?.phase??""):"";return`${t}|${r}|${i}|${c}|${l}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let s=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=s,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=O(i),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return p`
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
      `;let t=this._data,r=this._config.show_header!==!1,i=Array.isArray(t.deviations)?t.deviations:[],s=Array.isArray(t.tips)?t.tips:[],o=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return p`
      <ha-card>
        ${r?p`
              <div class="pt-header">
                <div class="pt-heading">📖 ${t.heading}</div>
                ${t.growbox?p`<span class="pt-tent-badge">${t.growbox}</span>`:f}
              </div>
            `:f}

        <div class="pt-summary">
          <strong>${t.phase_title}</strong>
          ${t.targets_summary?p` · ${t.targets_label}:
                <span class="pt-targets">${t.targets_summary}</span>`:f}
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
            `:f}

        <ul class="pt-list">
          ${s.map(n=>p`<li>${n}</li>`)}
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
            `:f}
      </ha-card>
    `}};U("kraut-control-phase-tip-card",Te);Q({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});var I=1440,kt=4,Kt=592,at=7,ct=26,Nr=18;function Bt(a,e){if(!Number.isFinite(e)||e<=0)return[];let t=(a%I+I)%I;if(e>=I)return[{startMin:0,endMin:I}];let r=t+e;return r<=I?[{startMin:t,endMin:r}]:[{startMin:t,endMin:I},{startMin:0,endMin:r-I}]}function Zi(a,e){let t=(a%I+I)%I,r=(e%I+I)%I,i=t===r?I:(r-t+I)%I;return Bt(t,i)}function Yi(a){let e=a.mode??"normal",t=a.quiet_hours_enabled?Zi(a.quiet_hours_start_minutes??1320,a.quiet_hours_end_minutes??420):[];if(e==="continuous_dark")return{litSegments:[],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};if(e==="continuous_light")return{litSegments:[{startMin:0,endMin:I}],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};let r=a.lights_on_minutes??360,s=Math.max(0,Math.min(24,a.hours_on??18))*60,o=Bt(r,s),n=Math.min(s/2,Math.max(0,a.sunrise_ramp_minutes??0)),c=Math.min(s/2,Math.max(0,a.sunset_ramp_minutes??0)),l=Math.min(s,Math.max(0,a.pre_dark_purge_minutes??0)),u=a.is_dimmable&&n>0?Bt(r,n):[],d=a.is_dimmable&&c>0?Bt(r+s-c,c):[],h=l>0?Bt(r+s-l,l):[];return{litSegments:o,sunriseSegments:u,sunsetSegments:d,purgeSegments:h,quietSegments:t}}function Qi(a){let e=Math.max(0,Math.round(a)),t=Math.floor(e/60),r=e%60;return t<=0?`${r} min`:r===0?`${t} h`:`${t} h ${r} min`}function Ji(a,e,t){let r=a.server_local_minutes??0,i=typeof t=="number"&&Number.isFinite(t)?t:a.server_now_utc?Date.parse(a.server_now_utc):Number.NaN;if(!Number.isFinite(i))return(r%I+I)%I;let s=Math.max(0,(e-i)/6e4);return((r+s)%I+I)%I}function Xi(a,e){if(a.mode!=="normal")return null;if(a.next_transition_utc){let t=Date.parse(a.next_transition_utc);if(Number.isFinite(t))return Math.max(0,(t-e)/6e4)}return a.minutes_until_transition??null}function nt(a){let e=Math.max(0,Math.min(I,a));return kt+e/I*Kt}function St(a){let e=(Math.floor(a)%I+I)%I,t=String(Math.floor(e/60)).padStart(2,"0"),r=String(e%60).padStart(2,"0");return`${t}:${r}`}function ta(a,e){let t=r=>Number.isInteger(r)?String(r):String(Number(r.toFixed(1)));return`${t(a)}/${t(e)}`}function ea(a){let e=t=>{if(t.length===0)return"";let r=t[0],i=t[t.length-1];return`${St(r.startMin)}\u2013${St(i.endMin)}`};return[e(a.sunriseSegments),e(a.sunsetSegments)].filter(Boolean).join(" \xB7 ")}function ra(a){if(!a.has_grow_light)return null;let e=a.labels??{},t=typeof a.actual_light_is_on=="boolean"?a.actual_light_is_on:!!a.is_lights_on,i=[t?e.state_on??"On":e.state_off??"Off"];if(t&&a.is_dimmable&&typeof a.current_light_pct=="number"&&Number.isFinite(a.current_light_pct)&&a.current_light_pct>0&&i.push(`${Math.round(a.current_light_pct)}%`),typeof a.current_light_power_w=="number"&&Number.isFinite(a.current_light_power_w)&&(t||a.current_light_power_w>=.5)){let s=a.current_light_power_w>=10?Math.round(a.current_light_power_w).toString():a.current_light_power_w.toFixed(1);i.push(`${s} W`)}return{isOn:t,text:i.join(" \xB7 ")}}var Ae=class extends H{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._fetchedAtMs=null;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._nowMs=Date.now()}static{this.styles=[J,N`
      ha-card {
        padding: 14px 16px 12px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .lc-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .lc-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .lc-tent-badge {
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .lc-status-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 6px 12px;
        margin-bottom: 8px;
        font-size: 0.95rem;
        line-height: var(--kc-lh-tight);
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
      .lc-countdown {
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        font-size: var(--kc-font-m);
      }
      .lc-countdown strong {
        color: var(--primary-text-color);
      }
      .lc-timeline {
        width: 100%;
      }
      .lc-now-track {
        position: relative;
        height: 18px;
        margin-bottom: 2px;
      }
      .lc-now-lbl {
        position: absolute;
        top: 0;
        font-size: var(--kc-font-xs);
        font-weight: 700;
        line-height: 1.25;
        color: var(--primary-text-color);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        transform: translateX(-50%);
      }
      .lc-now-lbl.is-start {
        transform: translateX(0);
      }
      .lc-now-lbl.is-end {
        transform: translateX(-100%);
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
      .lc-axis-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 3px;
        font-size: var(--kc-font-xs);
        line-height: 1.2;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .lc-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .lc-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.3;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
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
      .lc-chip.is-lamp {
        color: var(--primary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .lc-chip.is-lamp.is-on {
        background: color-mix(in srgb, #f59e0b 12%, transparent);
        border-color: color-mix(in srgb, #f59e0b 38%, transparent);
      }
      .lc-chip ha-icon {
        --mdc-icon-size: 15px;
        color: var(--secondary-text-color);
      }
      .lc-chip.is-lamp.is-on ha-icon {
        color: #f59e0b;
      }
      .lc-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
      }
      .lc-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
      .lc-error {
        font-size: var(--kc-font-m);
        color: var(--error-color, #d9534f);
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-light-cycle-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{if(this._nowMs=Date.now(),this._data?.next_transition_utc){let t=Date.parse(this._data.next_transition_utc);Number.isFinite(t)&&this._nowMs>=t+2e3&&(this._lastFetchKey="",this._maybeRefresh())}},3e4))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||"",n=this._data?.status_entity_id||i,c=this._data?.next_transition_entity_id||"",l=this._data?.quiet_hours_entity_id||"",u=this._data?.grow_light_entity_id||"",d=this._data?.light_power_sensor_entity_id||"",h=o&&s?s[o]?.state??"":"",g=n&&s?s[n]?.state??"":"",m=n&&s?String(s[n]?.attributes?.is_lights_on??""):"",v=c&&s?s[c]?.state??"":"",w=l&&s?s[l]?.state??"":"",k=u&&s?s[u]?.state??"":"",E=d&&s?s[d]?.state:void 0,T=E!==void 0?Number(E):NaN,C=Number.isFinite(T)?String(Math.round(T*2)/2):E??"";return`${t}|${r}|${i}|${h}|${g}|${m}|${v}|${w}|${k}|${C}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/light_cycle",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let s=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=s;let o=Date.now();this._fetchedAtMs=o,this._nowMs=o,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=O(i),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_renderTimelineSvg(t,r,i){let s=`lc-clip-${t.entry_id||"default"}`,o=nt(i),n=Math.max(0,Math.min(100,i/I*100)),c=St(i),l=n<8?"is-start":n>92?"is-end":"",u=this._lbl("ramp_label","Sunrise/Sunset ramp");return p`
      <div class="lc-timeline">
        <div class="lc-now-track" aria-hidden="true">
          <span
            class="lc-now-lbl ${l}"
            style="left:${n.toFixed(2)}%"
          >
            ${c}
          </span>
        </div>
        <div class="lc-svg-wrap">
          <svg
            class="lc-svg"
            viewBox="0 0 600 40"
            role="img"
            aria-label="${this._lbl("heading","24h Light Cycle")}"
          >
            <defs>
              <clipPath id="${s}">
                <rect
                  x="${kt}"
                  y="${at}"
                  width="${Kt}"
                  height="${ct}"
                  rx="7"
                  ry="7"
                ></rect>
              </clipPath>
              <linearGradient id="lc-lit-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#fbbf24"></stop>
                <stop offset="100%" stop-color="#f59e0b"></stop>
              </linearGradient>
              <linearGradient id="lc-sunrise-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#312e81" stop-opacity="0.92"></stop>
                <stop offset="48%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                <stop offset="100%" stop-color="#fbbf24" stop-opacity="0"></stop>
              </linearGradient>
              <linearGradient id="lc-sunset-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#f59e0b" stop-opacity="0"></stop>
                <stop offset="52%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                <stop offset="100%" stop-color="#312e81" stop-opacity="0.92"></stop>
              </linearGradient>
            </defs>

            <!-- Dark-period base track -->
            <g clip-path="url(#${s})">
              <rect
                x="${kt}"
                y="${at}"
                width="${Kt}"
                height="${ct}"
                fill="#263159"
              ></rect>

              <!-- Lit segments (supports overnight wrap) -->
              ${r.litSegments.map(d=>{let h=nt(d.startMin),g=Math.max(1,nt(d.endMin)-h);return xt`<rect x="${h}" y="${at}" width="${g}" height="${ct}" fill="url(#lc-lit-grad)"></rect>`})}

              <!-- Sunrise ramp overlay (enforces visual minimum width for 15-20 min ramps, W-08) -->
              ${r.sunriseSegments.map(d=>{let h=nt(d.startMin),g=nt(d.endMin)-h,m=kt+Kt-h,v=Math.min(m,Math.max(Nr,g)),w=`${St(d.startMin)}\u2013${St(d.endMin)}`;return xt`<rect x="${h}" y="${at}" width="${v}" height="${ct}" fill="url(#lc-sunrise-grad)"><title>${u}: ${w}</title></rect>`})}

              <!-- Sunset ramp overlay -->
              ${r.sunsetSegments.map(d=>{let h=nt(d.endMin),g=h-nt(d.startMin),m=h-kt,v=Math.min(m,Math.max(Nr,g)),w=Math.max(kt,h-v),k=`${St(d.startMin)}\u2013${St(d.endMin)}`;return xt`<rect x="${w}" y="${at}" width="${v}" height="${ct}" fill="url(#lc-sunset-grad)"><title>${u}: ${k}</title></rect>`})}

              <!-- Pre-Dark Purge band (top ribbon before lights-off) -->
              ${r.purgeSegments.map(d=>{let h=nt(d.startMin),g=Math.max(4,nt(d.endMin)-h);return xt`<rect x="${h}" y="${at}" width="${g}" height="6" fill="#00acc1" fill-opacity="0.95"></rect>`})}

              <!-- Quiet hours overlay (bottom ribbon) -->
              ${r.quietSegments.map(d=>{let h=nt(d.startMin),g=Math.max(3,nt(d.endMin)-h);return xt`<rect x="${h}" y="${at+ct-5}" width="${g}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`})}
            </g>

            <!-- Subtle outer border -->
            <rect
              x="${kt}"
              y="${at}"
              width="${Kt}"
              height="${ct}"
              rx="7"
              ry="7"
              fill="none"
              stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
              stroke-width="1"
            ></rect>

            <!-- Hour grid ticks -->
            ${[0,360,720,1080,1440].map(d=>{let h=nt(d);return xt`
                <line x1="${h}" y1="${at+ct}" x2="${h}" y2="${at+ct+5}" stroke="var(--divider-color, rgba(127, 127, 127, 0.55))" stroke-width="1"></line>
              `})}

            <!-- Live wall-clock marker -->
            <line
              x1="${o}"
              y1="${at-3}"
              x2="${o}"
              y2="${at+ct+4}"
              stroke="var(--primary-text-color, #111)"
              stroke-width="2"
            ></line>
            <circle
              cx="${o}"
              cy="${at-3}"
              r="3.5"
              fill="var(--primary-color, #03a9f4)"
              stroke="var(--ha-card-background, #fff)"
              stroke-width="1.5"
            ></circle>
          </svg>
        </div>
        <!-- HTML hour axis labels: never shrink with SVG width (W-09) -->
        <div class="lc-axis-row" aria-hidden="true">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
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
      `;let t=this._data,r=this._config.show_header!==!1,i=t.mode??"normal",s=Yi(t),o=Ji(t,this._nowMs,this._fetchedAtMs),n=ta(t.hours_on??0,t.hours_off??24),c=Xi(t,this._nowMs),l,u=f;if(i==="continuous_dark")l=`\u{1F319} ${this._lbl("continuous_dark","Continuous dark (0/24) \u2014 no scheduled switch")}`;else if(i==="continuous_light")l=`\u2600\uFE0F ${this._lbl("continuous_light","Continuous light (24/0) \u2014 no scheduled switch")}`;else{let k=!!t.is_lights_on,E=k?`\u2600\uFE0F ${this._lbl("day_period","Day period")}`:t.dark_period_light_leak_guard?`\u{1F6E1}\uFE0F ${this._lbl("dark_period_protected","Dark period protected")}`:`\u{1F319} ${this._lbl("dark_period","Dark period")}`,T=k&&t.is_dimmable&&typeof t.current_light_pct=="number"&&t.current_light_pct>0?` \xB7 ${Math.round(t.current_light_pct)}%`:"";l=`${E} (${n})${T}`;let C=t.next_transition_local||(t.next_transition_action==="off"?t.lights_off_time:t.lights_on_time)||"";if(C){let L=(t.next_transition_action==="off"?this._lbl("lights_off_at","Lights off at {time}"):this._lbl("lights_on_at","Lights on at {time}")).replace("{time}",C),Z=c!==null?this._lbl("in_duration","in {duration}").replace("{duration}",Qi(c)):"";u=p`
          <span class="lc-countdown">
            <strong>${L}</strong>${Z?` (${Z})`:""}
          </span>
        `}}let d=Math.round(t.sunrise_ramp_minutes??0),h=Math.round(t.sunset_ramp_minutes??0),g=i==="normal"&&!!t.is_dimmable&&(d>0||h>0),m=d>0&&h>0&&d!==h?`${d} / ${h} min`:`${d>0?d:h} min`,v=i==="normal"&&(t.pre_dark_purge_minutes??0)>0,w=ra(t);return p`
      <ha-card>
        ${r?p`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading","24h Light Cycle")}
                </div>
                ${t.growbox?p`<span class="lc-tent-badge">${t.growbox}</span>`:f}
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
          ${w?p`
                <span
                  class="lc-chip is-lamp ${w.isOn?"is-on":""}"
                >
                  <ha-icon
                    icon="${w.isOn?"mdi:lightbulb-on-outline":"mdi:lightbulb-outline"}"
                  ></ha-icon>
                  ${this._lbl("lamp_label","Lamp")}: ${w.text}
                </span>
              `:f}
          ${i==="normal"&&t.lights_on_time&&t.lights_off_time?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${t.lights_on_time}–${t.lights_off_time}
                </span>
              `:f}
          ${t.dark_period_light_leak_guard?p`
                <span class="lc-chip is-guard">
                  🛡️ ${this._lbl("flowering_guard","Flowering dark guard")}
                  <kc-tooltip
                    label=${this._lbl("flowering_guard","Flowering dark guard")}
                    text=${this._lbl("flowering_guard_tooltip","Blocks light leaks, inspection lights, and camera snapshots during the flowering dark period.")}
                  ></kc-tooltip>
                </span>
              `:f}
          ${g?p`
                <span class="lc-chip">
                  ${this._lbl("ramp_label","Sunrise/Sunset ramp")}:
                  ${m}
                  <kc-tooltip
                    label=${this._lbl("ramp_label","Sunrise/Sunset ramp")}
                    text=${[ea(s),this._lbl("ramp_tooltip","Gently ramps grow-light intensity up at lights-on and down before lights-off to reduce light stress.")].filter(Boolean).join(" \u2014 ")}
                  ></kc-tooltip>
                </span>
              `:f}
          ${v?p`
                <span class="lc-chip ${t.in_pre_dark_purge?"is-purge":""}">
                  <span class="lc-dot" style="background:#00acc1"></span>
                  ${this._lbl("purge_label","Pre-Dark Purge")}:
                  ${Math.round(t.pre_dark_purge_minutes??0)} min
                  <kc-tooltip
                    label=${this._lbl("purge_label","Pre-Dark Purge")}
                    text=${this._lbl("purge_tooltip","Boosts exhaust shortly before lights-off to lower absolute humidity ahead of the dark-period temperature drop.")}
                  ></kc-tooltip>
                </span>
              `:f}
          ${t.quiet_hours_enabled?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#9575cd"></span>
                  ${this._lbl("quiet_hours_label","Quiet hours")}:
                  ${t.quiet_hours_start}–${t.quiet_hours_end}
                  <kc-tooltip
                    label=${this._lbl("quiet_hours_label","Quiet hours")}
                    text=${this._lbl("quiet_hours_tooltip","Caps maximum fan speed during the configured quiet window (P0\u2013P1 safety guards still take priority).")}
                  ></kc-tooltip>
                </span>
              `:f}
          ${t.inspection_light_active?p`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active","Inspection light active")}
                </span>
              `:f}
          ${t.thermal_shutoff_active?p`
                <span class="lc-chip is-danger">
                  🌡️ ${this._lbl("thermal_shutoff","Thermal shutoff (P0)")}
                </span>
              `:t.thermal_dimming_active?p`
                  <span class="lc-chip is-warn">
                    🌡️ ${this._lbl("thermal_dim","Thermal dimming")}
                  </span>
                `:f}
        </div>
      </ha-card>
    `}};U("kraut-control-light-cycle-card",Ae);Q({type:"kraut-control-light-cycle-card",name:"KrautControl 24h Light Cycle",description:"Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",preview:!0});function Hr(a,e){if(!a)return null;let t=Date.parse(a);if(!Number.isFinite(t))return null;let r=Math.max(1,Math.ceil((t-e)/6e4));if(r<60)return`${r} min`;let i=Math.floor(r/60),s=r%60;if(i<24)return s>0?`${i} h ${s} min`:`${i} h`;let o=Math.floor(i/24),n=i%24;return n>0?`${o} d ${n} h`:`${o} d`}function zr(a){switch(a){case"grow_light":return"#f59e0b";case"exhaust_fan":case"circulation_fan":case"room_ventilation":return"#06b6d4";case"humidifier":case"dehumidifier":case"irrigation_valve":return"#3b82f6";case"heater":return"#f97316";case"cooler":return"#38bdf8";case"shading_cover":return"#6366f1";case"co2_valve":return"#10b981";default:return"var(--primary-color, #03a9f4)"}}function ia(a){if(a.is_unavailable)return{primary:a.actual_label,target:null,hint:null,diverging:!1};let e=!!(a.has_command&&a.target_label&&a.target_label!=="\u2014"),t=typeof a.is_converged=="boolean"?a.is_converged:!e||a.actual_label===a.target_label;return e&&!t&&a.actual_label!==a.target_label?{primary:a.actual_label,target:a.target_label,hint:a.target_hint??null,diverging:!0}:{primary:a.actual_label,target:null,hint:a.actual_is_on?a.target_hint??null:null,diverging:!1}}function aa(a){let e=[],t=new Map;for(let i of a){let s=i.scope||"tent",o=t.get(s);o||(o={label:i.scope_label||s,devs:[]},t.set(s,o),e.push(s)),o.devs.push(i)}let r=e.length>1;return e.map(i=>{let s=t.get(i),o=[],n=new Map;for(let l of s.devs){let u=l.role||l.actuator_id,d=n.get(u);d||(d=[],n.set(u,d),o.push(u)),d.push(l)}let c=o.map(l=>{let u=n.get(l);if(u.length===1)return{kind:"single",device:u[0]};let d=u[0],h=!!d.reason_label&&u.every(m=>m.reason_label===d.reason_label),g=!!d.priority&&u.every(m=>m.priority===d.priority);return{kind:"group",role:l,roleLabel:d.role_label||l,icon:d.icon,devices:u,sharedReason:h?d.reason_label:null,sharedPriority:g?d.priority:null}});return{scope:i,scopeLabel:s.label,showHeading:r,items:c}})}function Or(a){switch(a){case"P0":return"prio-p0";case"P1":return"prio-p1";case"P2":return"prio-p2";case"P3":return"prio-p3";case"P4":return"prio-p4";default:return"prio-none"}}var Ur=2500,sa=3e4;function oa(a){if(a===void 0)return"";let e=Number(a);return Number.isFinite(e)?String(Math.round(e*2)/2):a}function Kr(a){a?.unref?.()}var Re=class extends H{constructor(){super();this._hass=null;this._lastCoreWatchKey="";this._lastPowerWatchKey="";this._lastPowerRefreshMs=0;this._powerDebounceTimer=null;this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._actionError=null,this._openMenuId=null,this._openMenuMode="pause",this._busyIds=new Set,this._resumingAll=!1,this._nowMs=Date.now()}static{this.styles=[J,mt,N`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }

      .ac-wrap {
        container-type: inline-size;
        container-name: ac-card;
      }

      .ac-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }

      .ac-title {
        font-size: var(--kc-card-title-size, 1rem);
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
        padding: 2px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
      }

      .ac-badge.is-amber {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--primary-text-color);
      }

      .ac-resume-all-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 10px;
        border-radius: var(--kc-radius-pill);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 58%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      .ac-resume-all-btn ha-icon {
        --mdc-icon-size: 14px;
      }

      .ac-resume-all-btn:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 26%,
          transparent
        );
      }

      .ac-resume-all-btn:disabled {
        opacity: 0.55;
        cursor: default;
      }

      .ac-safety-note {
        font-size: var(--kc-font-xs);
        line-height: var(--kc-lh-normal);
        color: var(--secondary-text-color);
        padding: 7px 10px;
        border-radius: var(--kc-radius-s);
        margin-bottom: 8px;
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 10%,
          transparent
        );
        border-left: 3px solid var(--warning-color, #ff9800);
      }

      .ac-scope-heading {
        font-size: var(--kc-font-xs);
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--secondary-text-color);
        padding: 10px 6px 4px;
      }

      .ac-scope-section:first-of-type .ac-scope-heading {
        padding-top: 2px;
      }

      /* Desktop table header (hidden on mobile < 680px) */
      .ac-table-head {
        display: none;
      }

      .ac-list {
        display: flex;
        flex-direction: column;
      }

      /* Mobile-first 2-line divider row (no box-in-box borders) */
      .ac-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "ident actions"
          "meta meta"
          "menu menu";
        align-items: center;
        column-gap: 8px;
        row-gap: 4px;
        padding: 9px 6px;
        border-top: 1px solid var(--kc-divider);
        background: transparent;
        transition: background-color 0.15s ease;
      }

      .ac-scope-section .ac-list > .ac-row:first-child,
      .ac-scope-section .ac-list > .ac-group:first-child > .ac-group-head {
        border-top: none;
      }

      .ac-row:hover {
        background: var(--kc-hover-bg);
      }

      .ac-row.is-excluded {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 9%,
          transparent
        );
      }

      .ac-row.is-hold {
        background: color-mix(in srgb, #fb8c00 8%, transparent);
      }

      .ac-row.is-fault {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 9%,
          transparent
        );
      }

      /* Grouped same-role header & subrows (W-12) */
      .ac-group-head {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "ident prio"
          "reason reason";
        align-items: center;
        column-gap: 8px;
        row-gap: 2px;
        padding: 9px 6px 5px;
        border-top: 1px solid var(--kc-divider);
        color: var(--primary-text-color);
      }

      .ac-group-ident {
        grid-area: ident;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }

      .ac-group-title {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
      }

      .ac-group-count {
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
        padding: 1px 6px;
        border-radius: var(--kc-radius-pill);
        background: var(--kc-surface-subtle);
      }

      .ac-group-reason {
        grid-area: reason;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        padding-left: 28px;
      }

      .ac-group-prio {
        grid-area: prio;
        justify-self: end;
      }

      .ac-row.is-subrow {
        padding-top: 7px;
        padding-bottom: 7px;
        padding-left: 26px;
        border-top: 1px solid
          color-mix(in srgb, var(--kc-divider) 65%, transparent);
        position: relative;
      }

      .ac-row.is-subrow::before {
        content: "";
        position: absolute;
        left: 14px;
        top: 6px;
        bottom: 6px;
        width: 2px;
        border-radius: 2px;
        background: var(--kc-divider);
      }

      .ac-ident {
        grid-area: ident;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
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
        flex: 0 0 auto;
        color: var(--ac-icon-color, var(--primary-color, #03a9f4));
        transition: color 0.18s ease;
      }

      .ac-icon.is-off {
        color: var(--disabled-text-color, rgba(127, 127, 127, 0.55));
      }

      .ac-icon.is-paused {
        color: var(--warning-color, #ff9800);
      }

      .ac-icon.is-fault {
        color: var(--error-color, #e53935);
      }

      .ac-ident-text {
        min-width: 0;
      }

      .ac-name {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .ac-sub {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        line-height: 1.25;
        margin-top: 1px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* Mobile meta wrapper (flattens via display:contents on desktop >= 680px) */
      .ac-meta {
        grid-area: meta;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 10px;
        padding-left: 28px;
        font-size: var(--kc-font-s);
        line-height: 1.35;
      }

      .ac-row.is-subrow .ac-meta {
        padding-left: 0;
      }

      .ac-status-cell {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-variant-numeric: tabular-nums;
        font-size: var(--kc-font-s);
        font-weight: 500;
        min-width: 0;
        flex-wrap: wrap;
      }

      .ac-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex: 0 0 auto;
        background: rgba(127, 127, 127, 0.42);
      }

      .ac-dot.is-on {
        background: #22c55e;
      }

      .ac-dot.is-pulse {
        box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
        animation: kc-dot-pulse 2.4s ease-out infinite;
      }

      .ac-dot.is-paused {
        background: var(--warning-color, #ff9800);
      }

      .ac-dot.is-fault {
        background: var(--error-color, #e53935);
      }

      @keyframes kc-dot-pulse {
        0% {
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
        }
        70% {
          box-shadow: 0 0 0 6px rgba(34, 197, 94, 0);
        }
        100% {
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .ac-dot.is-pulse {
          animation: none;
        }
        .ac-row,
        .ac-icon,
        .ac-icon-btn,
        .ac-resume-all-btn {
          transition: none;
        }
      }

      .ac-val-actual {
        color: var(--primary-text-color);
      }

      .ac-arrow {
        color: var(--warning-color, #ff9800);
        font-weight: 700;
      }

      .ac-val-target {
        color: var(--warning-color, #ed6c02);
        font-weight: 600;
      }

      .ac-val-hint {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-weight: 400;
      }

      .ac-power-cell {
        font-size: var(--kc-font-xs);
        font-variant-numeric: tabular-nums;
        color: var(--secondary-text-color);
        white-space: nowrap;
      }

      .ac-power-cell.is-empty {
        display: none;
      }

      .ac-reason-cell {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        min-width: 0;
        overflow-wrap: anywhere;
      }

      .ac-prio-cell {
        display: inline-flex;
        align-items: center;
      }

      .ac-prio {
        display: inline-block;
        padding: 1px 6px;
        border-radius: var(--kc-radius-s);
        font-size: var(--kc-font-xs);
        font-weight: 700;
        letter-spacing: 0.02em;
        line-height: 1.4;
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

      .prio-none {
        background: var(
          --secondary-background-color,
          rgba(127, 127, 127, 0.14)
        );
        color: var(--secondary-text-color);
      }

      /* Actions cell with 36x36 icon-only buttons (W-11 & W-20) */
      .ac-actions {
        grid-area: actions;
        display: inline-flex;
        align-items: center;
        justify-content: flex-end;
        gap: 4px;
      }

      .ac-ctrl-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 7px;
        border-radius: var(--kc-radius-pill);
        font-size: 0.72rem;
        font-weight: 600;
        white-space: nowrap;
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--primary-text-color);
      }

      .ac-icon-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        padding: 0;
        border-radius: 50%;
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        cursor: pointer;
        flex: 0 0 auto;
        transition:
          background-color 0.15s ease,
          color 0.15s ease,
          border-color 0.15s ease;
      }

      .ac-icon-btn ha-icon {
        --mdc-icon-size: 18px;
      }

      .ac-icon-btn:hover:not(:disabled) {
        background: var(--kc-hover-bg);
        color: var(--primary-text-color);
        border-color: var(--kc-divider);
      }

      .ac-icon-btn[aria-expanded="true"] {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--warning-color, #ed6c02);
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 45%,
          transparent
        );
      }

      .ac-icon-btn.is-resume {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #ed6c02);
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 50%,
          transparent
        );
      }

      .ac-icon-btn.is-resume:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 30%,
          transparent
        );
      }

      .ac-icon-btn:disabled {
        opacity: 0.45;
        cursor: default;
      }

      button:focus-visible {
        outline: 2px solid var(--primary-color, #03a9f4);
        outline-offset: 2px;
      }

      .ac-menu {
        grid-area: menu;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding-top: 6px;
        margin-top: 2px;
        border-top: 1px dashed var(--kc-divider);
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
        border-radius: var(--kc-radius-s);
        padding: 5px 10px;
        font-size: var(--kc-font-xs);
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
        border-color: var(--kc-border-strong);
        background: transparent;
        color: var(--secondary-text-color);
      }

      .ac-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }

      .ac-error {
        font-size: var(--kc-font-s);
        color: var(--error-color, #d9534f);
        margin-bottom: 6px;
      }

      /* Desktop 6-column table layout via Container Query (W-15) */
      @container ac-card (min-width: 680px) {
        .ac-table-head {
          display: grid;
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          align-items: center;
          column-gap: 10px;
          padding: 4px 8px 7px;
          border-bottom: 1px solid var(--kc-divider);
          font-size: var(--kc-font-xs);
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          color: var(--secondary-text-color);
        }

        .ac-th-power {
          text-align: right;
        }

        .ac-th-prio {
          text-align: center;
        }

        .ac-th-action {
          text-align: right;
        }

        .ac-row {
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          grid-template-areas:
            "ident status power reason prio actions"
            "menu menu menu menu menu menu";
          column-gap: 10px;
          row-gap: 0;
          padding: 7px 8px;
        }

        .ac-meta {
          display: contents;
        }

        .ac-status-cell {
          grid-area: status;
        }

        .ac-power-cell {
          grid-area: power;
          text-align: right;
          display: block;
        }

        .ac-power-cell.is-empty {
          display: block;
          opacity: 0.45;
        }

        .ac-reason-cell {
          grid-area: reason;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 5px;
        }

        .ac-prio-cell {
          grid-area: prio;
          justify-content: center;
        }

        .ac-group-head {
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          grid-template-areas: "ident . . reason prio .";
          column-gap: 10px;
          padding: 8px 8px 4px;
        }

        .ac-group-reason {
          padding-left: 0;
        }

        .ac-group-prio {
          justify-self: center;
        }

        .ac-row.is-subrow {
          padding-left: 8px;
        }

        .ac-row.is-subrow .ac-ident {
          padding-left: 20px;
        }

        .ac-row.is-subrow::before {
          left: 17px;
        }

        .ac-menu {
          margin-top: 6px;
        }
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_actionError:{state:!0},_openMenuId:{state:!0},_openMenuMode:{state:!0},_busyIds:{state:!0},_resumingAll:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-actuators-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._nowMs=Date.now(),this._hass&&!this._loading&&Date.now()>=this._retryAfterMs&&(typeof document>"u"||!document.hidden)&&this._maybeRefresh(!0)},sa),Kr(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null),this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null)}setConfig(t){this._config=t||{},this._lastCoreWatchKey="",this._lastPowerWatchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){let t=this._data?.devices?.length??3;return Math.max(3,Math.min(8,1+Math.ceil(t*.7)))}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeCoreWatchKey(){let t=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._config.scope||"all",o=this._hass?.states,n=this._data?.status_entity_id||i,c=this._data?.lung_room_status_entity_id||"",l=[t,r,i,s];if(n&&o&&o[n]){let u=o[n];l.push(u?.state??"",String(u?.last_updated??""),String(u?.attributes?.reason_key??""),String(u?.attributes?.excluded_actuators_count??""),String(u?.attributes?.manual_override_active??""))}if(c&&o&&o[c]){let u=o[c];l.push(u?.state??"",String(u?.last_updated??""))}if(this._data?.devices&&o)for(let u of this._data.devices){let d=o[u.actuator_id];if(d&&l.push(`${u.actuator_id}=${d.state}:${String(d.attributes?.percentage??d.attributes?.brightness??"")}:${String(d.attributes?.hvac_action??"")}:${String(d.attributes?.temperature??"")}`),u.extract_entity_id){let h=o[u.extract_entity_id];h&&l.push(`${u.extract_entity_id}=${h.state}:${String(h.attributes?.percentage??"")}`)}}return l.join("|")}_computePowerWatchKey(){let t=this._hass?.states;if(!this._data?.devices||!t)return"";let r=[],i=new Set;for(let s of this._data.devices){let o=s.power_sensor_entity_id;if(!o||i.has(o))continue;i.add(o);let n=t[o];n&&r.push(`${o}=${oa(n.state)}`)}return r.join("|")}async _maybeRefresh(t=!1){if(!this._hass||typeof this._hass.callWS!="function")return;let r=this._computeCoreWatchKey(),i=this._computePowerWatchKey(),s=r!==this._lastCoreWatchKey,o=i!==this._lastPowerWatchKey;if(!t&&!s&&!o&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;if(!t&&!s&&o&&this._data!==null){let c=Date.now(),l=c-this._lastPowerRefreshMs;if(l<Ur){this._powerDebounceTimer===null&&(this._powerDebounceTimer=setTimeout(()=>{this._powerDebounceTimer=null,this._lastPowerRefreshMs=Date.now(),this._maybeRefresh(!0)},Ur-l),Kr(this._powerDebounceTimer));return}this._lastPowerRefreshMs=c}this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null),this._lastCoreWatchKey=r,this._lastPowerWatchKey=i;let n=++this._fetchSeq;this._loading=!0,this._error=null;try{let c={type:"kraut_control/actuator_overview",language:this._resolvedLang()};this._config.growbox&&(c.growbox=this._config.growbox),this._config.entity&&(c.entity_id=this._config.entity),this._config.scope&&(c.scope=this._config.scope);let l=await this._hass.callWS(c);if(n!==this._fetchSeq)return;this._data=l,this._nowMs=Date.now(),this._retryAfterMs=0,this._lastCoreWatchKey=this._computeCoreWatchKey(),this._lastPowerWatchKey=this._computePowerWatchKey()}catch(c){if(n!==this._fetchSeq)return;this._error=O(c),this._retryAfterMs=Date.now()+15e3}finally{n===this._fetchSeq&&(this._loading=!1)}}_lbl(t,r){return this._data?.labels?.[t]??r}_openMoreInfo(t){this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}async _callExclusionService(t,r){this._hass&&(typeof this._hass.callService=="function"?await this._hass.callService("kraut_control","set_actuator_exclusion",r,{entity_id:t}):await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"set_actuator_exclusion",service_data:r,target:{entity_id:t}}))}async _setExclusion(t,r,i,s=!1){let o=this._data?.status_entity_id||this._config.entity;if(!this._hass||!o||this._busyIds.has(t))return;let n=new Set(this._busyIds);n.add(t),this._busyIds=n,this._actionError=null,this._openMenuId=null;let c={actuator_entity_id:t,excluded:r};r&&typeof i=="number"&&(c.duration_minutes=i,s&&(c.extend=!0));try{await this._callExclusionService(o,c),r&&s&&X(this._lbl("extended_toast","Pause extended."),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(l){this._actionError=O(l)}finally{let l=new Set(this._busyIds);l.delete(t),this._busyIds=l}}async _resumeAllInScope(){let t=this._data?.status_entity_id||this._config.entity,r=this._data?.devices??[];if(!this._hass||!t||this._resumingAll)return;let i=r.filter(n=>n.excluded||n.control_state==="manual_hold").map(n=>n.actuator_id);if(i.length===0)return;this._resumingAll=!0,this._actionError=null,this._openMenuId=null;let s=new Set(this._busyIds);for(let n of i)s.add(n);this._busyIds=s;let o=0;try{for(let n of i)await this._callExclusionService(t,{actuator_entity_id:n,excluded:!1}),o+=1;o>0&&X(this._lbl("resumed_all_toast","Resumed {count} paused device(s).").replace("{count}",String(o)),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(n){this._actionError=O(n),o>0&&await this._maybeRefresh(!0)}finally{let n=new Set(this._busyIds);for(let c of i)n.delete(c);this._busyIds=n,this._resumingAll=!1}}_toggleMenu(t,r){if(this._openMenuId===t&&this._openMenuMode===r){this._openMenuId=null;return}this._openMenuId=t,this._openMenuMode=r}_renderDurationMenu(t,r){let i=this._openMenuMode==="extend";return p`
      <div class="ac-menu" data-menu-mode="${this._openMenuMode}">
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${r}
          @click=${()=>this._setExclusion(t.actuator_id,!0,30,i)}
        >
          ${i?this._lbl("opt_plus_30m","+30 min"):this._lbl("opt_30m","30 min")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${r}
          @click=${()=>this._setExclusion(t.actuator_id,!0,120,i)}
        >
          ${i?this._lbl("opt_plus_2h","+2 h"):this._lbl("opt_2h","2 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${r}
          @click=${()=>this._setExclusion(t.actuator_id,!0,1440,i)}
        >
          ${i?this._lbl("opt_plus_24h","+24 h"):this._lbl("opt_24h","24 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${r}
          @click=${()=>this._setExclusion(t.actuator_id,!0,void 0,!1)}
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
    `}_renderDeviceRow(t,r){let i=!!r?.isSubrow,s=t.excluded,o=t.control_state==="manual_hold",n=t.control_state==="unavailable"||t.control_state==="mode_conflict",c=s||o,l=["ac-row"];i&&l.push("is-subrow"),s?l.push("is-excluded"):o?l.push("is-hold"):n&&l.push("is-fault");let u=this._busyIds.has(t.actuator_id)||this._resumingAll,d=this._openMenuId===t.actuator_id,h=d&&this._openMenuMode==="pause",g=d&&this._openMenuMode==="extend",m=["ac-icon"];n?m.push("is-fault"):c?m.push("is-paused"):t.actual_is_on||m.push("is-off");let v=["ac-dot"];n?v.push("is-fault"):c?v.push("is-paused"):t.actual_is_on&&(v.push("is-on"),t.control_state==="active"&&v.push("is-pulse"));let w=f;if(s){let M=Hr(t.excluded_until,this._nowMs),$=M?this._lbl("paused_remaining","Paused \xB7 {duration}").replace("{duration}",M):this._lbl("paused_indefinite","Paused \xB7 Manual");w=p`<span class="ac-ctrl-pill">⏸ ${$}</span>`}else if(o){let M=Hr(t.manual_hold_until,this._nowMs),$=M?this._lbl("hold_remaining","Hold \xB7 {duration}").replace("{duration}",M):t.control_state_label;w=p`<span class="ac-ctrl-pill">✋ ${$}</span>`}let k=ia(t),E=typeof t.power_w=="number",T=!r?.hideSharedReason||c||n,C=!!(t.priority&&(!r?.hideSharedPrio||n)),D=this._lbl("pause_btn","Pause"),L=this._lbl("resume_btn","Resume"),Z=this._lbl("extend_btn","Extend pause");return p`
      <div
        class="${l.join(" ")}"
        data-actuator-id="${t.actuator_id}"
        style="--ac-icon-color: ${zr(t.role)};"
      >
        <button
          type="button"
          class="ac-ident"
          @click=${()=>this._openMoreInfo(t.actuator_id)}
          title="${t.actuator_id}"
        >
          ${i?f:p`<ha-icon
                class="${m.join(" ")}"
                icon="${t.icon}"
              ></ha-icon>`}
          <div class="ac-ident-text">
            <div class="ac-name">${t.name}</div>
            ${i?f:p`<div class="ac-sub">${t.role_label}</div>`}
          </div>
        </button>

        <div class="ac-meta">
          <div class="ac-status-cell">
            <span class="${v.join(" ")}" aria-hidden="true"></span>
            <span class="ac-val-actual">${k.primary}</span>
            ${k.diverging&&k.target?p`
                  <span class="ac-arrow" aria-hidden="true">→</span>
                  <span class="ac-val-target">${k.target}</span>
                `:f}
            ${k.hint?p`<span class="ac-val-hint">${k.hint}</span>`:f}
          </div>

          <div class="ac-power-cell ${E?"":"is-empty"}">
            ${E?`${t.power_w} W`:"\u2014"}
          </div>

          <div class="ac-reason-cell">
            ${w}
            ${T?p`<span>${t.reason_label}</span>`:f}
          </div>

          <div class="ac-prio-cell">
            ${C?p`
                  <span class="ac-prio ${Or(t.priority)}">
                    ${t.priority}
                  </span>
                `:f}
          </div>
        </div>

        <div class="ac-actions">
          ${c?p`
                <button
                  type="button"
                  class="ac-icon-btn ac-extend-btn"
                  ?disabled=${u}
                  aria-label="${Z}"
                  title="${Z}"
                  aria-expanded=${g?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"extend")}
                >
                  <ha-icon icon="mdi:plus"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${u}
                  aria-label="${L}"
                  title="${L}"
                  @click=${()=>this._setExclusion(t.actuator_id,!1)}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                </button>
              `:p`
                <button
                  type="button"
                  class="ac-icon-btn ac-pause-btn"
                  ?disabled=${u}
                  aria-label="${D}"
                  title="${D}"
                  aria-expanded=${h?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"pause")}
                >
                  <ha-icon icon="mdi:pause"></ha-icon>
                </button>
              `}
        </div>

        ${d?this._renderDurationMenu(t,u):f}
      </div>
    `}_renderRoleGroup(t){let r=t.devices.some(n=>n.actual_is_on),i=t.devices.some(n=>n.control_state==="unavailable"||n.control_state==="mode_conflict"),s=t.devices.every(n=>n.excluded||n.control_state==="manual_hold"),o=["ac-icon"];return i?o.push("is-fault"):s?o.push("is-paused"):r||o.push("is-off"),p`
      <div class="ac-group" data-role-group="${t.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${zr(t.role)};"
        >
          <div class="ac-group-ident">
            <ha-icon
              class="${o.join(" ")}"
              icon="${t.icon}"
            ></ha-icon>
            <span class="ac-group-title">${t.roleLabel}</span>
            <span class="ac-group-count">${t.devices.length}</span>
          </div>
          ${t.sharedReason?p`<div class="ac-group-reason">${t.sharedReason}</div>`:f}
          ${t.sharedPriority?p`
                <div class="ac-group-prio">
                  <span class="ac-prio ${Or(t.sharedPriority)}">
                    ${t.sharedPriority}
                  </span>
                </div>
              `:f}
        </div>
        ${t.devices.map(n=>this._renderDeviceRow(n,{isSubrow:!0,hideSharedReason:!!t.sharedReason,hideSharedPrio:!!t.sharedPriority}))}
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
      `;let t=this._data,r=this._config.show_header!==!1,i=Array.isArray(t.devices)?t.devices:[],s=t.excluded_count??0,o=t.manual_hold_count??0,n=s+o,c=aa(i);return p`
      <ha-card>
        <div class="ac-wrap">
          ${r?p`
                <div class="ac-header">
                  <div class="ac-title">
                    ⚙️ ${this._lbl("heading","Regulated Devices")}
                  </div>
                  ${t.growbox?p`<span class="ac-badge">${t.growbox}</span>`:f}
                </div>
              `:f}

          ${n>0?p`
                <div class="ac-summary-bar">
                  ${s>0?p`
                        <span class="ac-badge is-amber">
                          ⏸
                          ${this._lbl("summary_excluded","{count} paused").replace("{count}",String(s))}
                        </span>
                      `:f}
                  ${o>0?p`
                        <span class="ac-badge is-amber">
                          ✋
                          ${this._lbl("summary_holds","{count} manual hold").replace("{count}",String(o))}
                        </span>
                      `:f}
                  <button
                    type="button"
                    class="ac-resume-all-btn"
                    ?disabled=${this._resumingAll}
                    @click=${()=>this._resumeAllInScope()}
                  >
                    <ha-icon icon="mdi:play"></ha-icon>
                    ${this._lbl("resume_all_btn","Resume all")}
                  </button>
                </div>
              `:f}

          ${s>0?p`
                <div class="ac-safety-note">
                  🛡️
                  ${this._lbl("p0_safety_note","P0 emergency cutoffs (water leak, \u2265 43 \xB0C over-temp) remain active even while paused.")}
                </div>
              `:f}

          ${this._actionError?p`<div class="ac-error" role="alert">
                ${this._actionError}
              </div>`:f}

          ${i.length===0?p`
                <div class="ac-hint">
                  ${this._lbl("empty","No actuators configured for this growbox yet.")}
                </div>
              `:p`
                <div class="ac-table-head" role="row">
                  <div>${this._lbl("col_device","Device & Role")}</div>
                  <div>
                    ${this._lbl("col_status","Actual / Target")}
                    <kc-tooltip
                      .text=${this._lbl("col_status_tip","Current measured state \u2192 Autopilot target (arrow shown only when adjusting).")}
                      .label=${this._lbl("col_status","Actual / Target")}
                      position="bottom"
                    ></kc-tooltip>
                  </div>
                  <div class="ac-th-power">
                    ${this._lbl("col_power","Power")}
                  </div>
                  <div>${this._lbl("col_reason","Reason")}</div>
                  <div class="ac-th-prio">
                    ${this._lbl("col_priority","Prio")}
                  </div>
                  <div class="ac-th-action">
                    ${this._lbl("col_action","Action")}
                  </div>
                </div>

                ${c.map(l=>p`
                    <div
                      class="ac-scope-section"
                      data-scope="${l.scope}"
                    >
                      ${l.showHeading?p`<div class="ac-scope-heading">
                            ${l.scopeLabel}
                          </div>`:f}
                      <div class="ac-list">
                        ${l.items.map(u=>u.kind==="group"?this._renderRoleGroup(u):this._renderDeviceRow(u.device))}
                      </div>
                    </div>
                  `)}
              `}
        </div>
      </ha-card>
    `}};U("kraut-control-actuators-card",Re);Q({type:"kraut-control-actuators-card",name:"KrautControl Regulated Devices",description:"Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0\u2013P4 priority, role grouping, and 1-click pause/extend controls.",preview:!0});var na=4,la=64,Br=300,ca=2e4,Gr={note:"#607d8b",watering_feeding:"#039be5",training:"#8e24aa",defoliation:"#43a047",transplant:"#8d6e63",ipm:"#fb8c00",milestone:"#fbc02d"};function Ee(a,e){if(!a)return"";let t=Date.parse(a);if(!Number.isFinite(t))return a.slice(0,16).replace("T"," ");try{return new Intl.DateTimeFormat(e||"en",{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(t))}catch{return a.slice(0,16).replace("T"," ")}}function Xt(a){let e=[];return typeof a.canopy_temp_c=="number"&&Number.isFinite(a.canopy_temp_c)&&e.push(`${a.canopy_temp_c.toFixed(1)} \xB0C`),typeof a.canopy_rh_pct=="number"&&Number.isFinite(a.canopy_rh_pct)&&e.push(`${Math.round(a.canopy_rh_pct)}% RH`),typeof a.leaf_vpd_kpa=="number"&&Number.isFinite(a.leaf_vpd_kpa)&&e.push(`${a.leaf_vpd_kpa.toFixed(2)} kPa`),e.join(" \xB7 ")}var Pe=class extends H{constructor(){super();this._hass=null;this._loading=!1;this._fetchSeq=0;this._lastSignature="";this._retryAfterMs=0;this._objectUrls=new Map;this._mediaExpiry=new Map;this._retriedPaths=new Set;this._fetchQueue=[];this._queuedPaths=new Set;this._inFlightPaths=new Set;this._mediaGeneration=0;this._visiblePaths=new Set;this._intersectionObserver=null;this._observedElementPaths=new WeakMap;this._lightboxTrigger=null;this._onKeyDownBound=t=>{t.key==="Escape"&&this._lightbox?(t.preventDefault(),this._closeLightbox()):t.key==="ArrowLeft"&&this._lightbox?.snapshotIndex!=null?(t.preventDefault(),this._stepLightbox(-1)):t.key==="ArrowRight"&&this._lightbox?.snapshotIndex!=null&&(t.preventDefault(),this._stepLightbox(1))};this._config={},this._payload=null,this._selectedRunId=null,this._category="note",this._noteText="",this._photoMode="none",this._filter="all",this._newestFirst=!0,this._submitting=!1,this._downloading=!1,this._feedbackText="",this._feedbackKind="",this._error=null,this._mediaUrls={},this._lightbox=null}static{this.styles=[J,Mt,mt,lt,N`
    ha-card {
      padding: 14px 16px;
      color: var(--primary-text-color);
      background: var(--kc-surface-card);
    }
    .jr-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .jr-title {
      font-size: var(--kc-card-title-size, 1rem);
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
      font-weight: 600;
    }
    .jr-dl-group {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    .jr-chip-btn {
      border: 1px solid var(--kc-border-strong);
      background: var(--kc-surface-subtle);
      color: var(--primary-text-color);
      border-radius: var(--kc-radius-pill);
      padding: 5px 11px;
      min-height: 32px;
      font-family: inherit;
      font-size: var(--kc-font-xs);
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
      padding: 3px 9px;
      border-radius: var(--kc-radius-pill);
      font-size: var(--kc-font-xs);
      font-weight: 600;
      background: var(--kc-surface-subtle);
      color: var(--secondary-text-color);
      border: 1px solid var(--kc-divider);
    }
    .jr-kpi.is-active-run {
      color: var(--success-color, #2e7d32);
      border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
      background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
    }
    .jr-composer {
      padding: 10px;
      border-radius: var(--kc-radius-m);
      border: 1px solid var(--kc-divider);
      background: var(--kc-surface-subtle);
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
      border: 1px solid var(--kc-border-strong);
      background: var(--kc-surface-card);
      color: var(--secondary-text-color);
      border-radius: var(--kc-radius-pill);
      padding: 4px 10px;
      font-family: inherit;
      font-size: var(--kc-font-xs);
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
      gap: 0;
      position: relative;
    }
    .jr-item {
      display: flex;
      gap: 10px;
      padding: 10px 8px 10px 11px;
      border-top: 1px solid var(--kc-divider);
      background: transparent;
      transition: background-color 0.15s ease;
    }
    .jr-item:first-child {
      border-top: none;
    }
    .jr-item:hover {
      background: var(--kc-hover-bg);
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
      font-size: var(--kc-font-xs);
      color: var(--secondary-text-color);
    }
    .jr-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: var(--kc-radius-pill);
      font-size: var(--kc-font-xs);
      font-weight: 600;
      background: var(--kc-surface-subtle);
      border: 1px solid var(--kc-divider);
      color: var(--primary-text-color);
    }
    .jr-item-text {
      font-size: var(--kc-font-m);
      line-height: var(--kc-lh-normal);
      color: var(--primary-text-color);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .jr-climate-line {
      font-size: var(--kc-font-xs);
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
      outline: var(--kc-focus-ring);
      outline-offset: 2px;
    }
  `]}static{this.properties={_config:{state:!0},_payload:{state:!0},_selectedRunId:{state:!0},_category:{state:!0},_noteText:{state:!0},_photoMode:{state:!0},_filter:{state:!0},_newestFirst:{state:!0},_submitting:{state:!0},_downloading:{state:!0},_feedbackText:{state:!0},_feedbackKind:{state:!0},_error:{state:!0},_mediaUrls:{state:!0},_lightbox:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-journal-card"}}connectedCallback(){super.connectedCallback(),typeof window<"u"&&window.addEventListener("keydown",this._onKeyDownBound),this._payload?.found&&this.updateComplete.then(()=>{this.isConnected&&this._observeOrHydrateMedia()})}updated(){this.isConnected&&this._payload?.found&&this._observeOrHydrateMedia()}disconnectedCallback(){super.disconnectedCallback(),typeof window<"u"&&window.removeEventListener("keydown",this._onKeyDownBound),this._teardownMediaLoader()}_teardownMediaLoader(){this._mediaGeneration+=1,this._fetchQueue.length=0,this._queuedPaths.clear(),this._inFlightPaths.clear(),this._retriedPaths.clear(),this._visiblePaths.clear(),this._intersectionObserver&&(this._intersectionObserver.disconnect(),this._intersectionObserver=null),this._observedElementPaths=new WeakMap,this._revokeObjectUrls()}_revokeObjectUrls(){if(this._objectUrls.size===0)return;let t={...this._mediaUrls};for(let[r,i]of this._objectUrls.entries())typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(i),t[r]===i&&delete t[r],this._mediaExpiry.delete(r);this._objectUrls.clear(),this._mediaUrls=t}setConfig(t){this._config=t||{},this._lastSignature="",this._retryAfterMs=0,this._hass&&this._loadJournal(void 0,!0)}set hass(t){if(this._hass=t,!t)return;let r=this._stateSignature(t);(r!==this._lastSignature||!this._payload&&!this._loading&&Date.now()>=this._retryAfterMs)&&(this._lastSignature=r,this._loadJournal())}get hass(){return this._hass}getCardSize(){return 6}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_stateSignature(t){let r=this._resolvedLang(),i=this._payload?.status_entity_id||this._config.entity||"",s=this._payload?.phase_entity_id||"",o=i&&t.states?.[i]?.state||"",n=s&&t.states?.[s]?.state||"";return`${r}|${this._selectedRunId||""}|${o}|${n}`}async _loadJournal(t,r=!1){if(!this._hass||typeof this._hass.callWS!="function"||!r&&this._loading&&t===void 0)return;let i=++this._fetchSeq;this._loading=!0;try{let s={type:"kraut_control/journal",language:this._resolvedLang()};this._config.growbox&&(s.growbox=this._config.growbox),this._config.entity&&(s.entity_id=this._config.entity);let o=t!==void 0?t:this._selectedRunId;o&&(s.run_id=o);let n=await this._hass.callWS(s);if(i!==this._fetchSeq)return;let c=this._payload?.selected_run?.run_id||null,l=n.selected_run?.run_id||null;c&&l&&c!==l&&this._teardownMediaLoader(),this._payload=n,this._error=null,this._retryAfterMs=0,n.found&&n.selected_run&&(this._selectedRunId=n.selected_run.run_id,!n.can_capture_snapshot_now&&this._photoMode==="capture"&&(this._photoMode="none"),!n.has_latest_snapshot&&this._photoMode==="latest"&&(this._photoMode="none"),typeof IntersectionObserver!="function"&&this._hydrateMediaUrls(n)),this._hass&&(this._lastSignature=this._stateSignature(this._hass))}catch(s){if(i!==this._fetchSeq)return;this._error=O(s),this._retryAfterMs=Date.now()+15e3}finally{i===this._fetchSeq&&(this._loading=!1)}}_isMediaFresh(t){if(!this._mediaUrls[t])return!1;let r=this._mediaExpiry.get(t);return r===void 0||Date.now()<r-ca}_touchObjectUrl(t){let r=this._objectUrls.get(t);r!==void 0&&(this._objectUrls.delete(t),this._objectUrls.set(t,r))}_storeObjectUrl(t,r){let i=this._objectUrls.get(t);i&&(typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(i),this._objectUrls.delete(t)),this._objectUrls.set(t,r);let s={...this._mediaUrls,[t]:r},o=this._lightbox?.path??null;for(;this._objectUrls.size>la;){let n=null;for(let l of this._objectUrls.keys())if(l!==t&&l!==o&&!this._visiblePaths.has(l)){n=l;break}if(n===null){for(let l of this._objectUrls.keys())if(l!==t&&l!==o){n=l;break}}if(n===null)break;let c=this._objectUrls.get(n);this._objectUrls.delete(n),c&&typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(c),s[n]===c&&delete s[n],this._mediaExpiry.delete(n)}this._mediaExpiry.delete(t),this._retriedPaths.delete(t),this._mediaUrls=s}_ensureIntersectionObserver(){return typeof IntersectionObserver!="function"?null:(this._intersectionObserver||(this._intersectionObserver=new IntersectionObserver(t=>{for(let r of t){let i=r.target.getAttribute("data-media-path");i&&(r.isIntersecting?(this._visiblePaths.add(i),this._enqueueMediaFetch(i)):this._visiblePaths.delete(i))}},{root:null,rootMargin:"200px 0px"})),this._intersectionObserver)}_observeOrHydrateMedia(){if(!this.isConnected||!this._payload?.found)return;let t=this._ensureIntersectionObserver();if(!t){this._hydrateMediaUrls(this._payload);return}let r=this.shadowRoot?.querySelectorAll("[data-media-path]");if(r)for(let i of r){let s=i.getAttribute("data-media-path");if(!s)continue;let o=this._observedElementPaths.get(i);o!==s&&(o!==void 0&&t.unobserve(i),this._observedElementPaths.set(i,s),t.observe(i))}}_hydrateMediaUrls(t){let r=new Set;for(let i of t.snapshots||[])i.image_url&&r.add(i.image_url);for(let i of t.timeline||[])i.image_url&&r.add(i.image_url);for(let i of r)this._enqueueMediaFetch(i)}_enqueueMediaFetch(t,r){if(!this._hass||!this.isConnected||!t)return;let i=!!r?.priority;if(!!!r?.forceRefresh&&this._isMediaFresh(t)){this._touchObjectUrl(t);return}if(!this._inFlightPaths.has(t)){if(this._queuedPaths.has(t)){if(i){let o=this._fetchQueue.indexOf(t);o>0&&(this._fetchQueue.splice(o,1),this._fetchQueue.unshift(t))}return}this._queuedPaths.add(t),i?this._fetchQueue.unshift(t):this._fetchQueue.push(t),this._drainFetchQueue()}}_drainFetchQueue(){if(!(!this._hass||!this.isConnected))for(;this._inFlightPaths.size<na&&this._fetchQueue.length>0;){let t=this._fetchQueue.shift();if(this._queuedPaths.delete(t),this._inFlightPaths.has(t))continue;this._inFlightPaths.add(t);let r=this._mediaGeneration;this._fetchMediaPath(t,r).finally(()=>{this._inFlightPaths.delete(t),r===this._mediaGeneration&&this.isConnected&&this._drainFetchQueue()})}}async _fetchMediaPath(t,r){if(!this._hass||r!==this._mediaGeneration||!this.isConnected)return null;try{if(typeof this._hass.fetchWithAuth=="function"){let i=await this._hass.fetchWithAuth(t);if(!i.ok||r!==this._mediaGeneration||!this.isConnected||typeof URL>"u"||typeof URL.createObjectURL!="function")return null;let s=await i.blob();if(r!==this._mediaGeneration||!this.isConnected)return null;let o=URL.createObjectURL(s);return r!==this._mediaGeneration||!this.isConnected?(typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(o),null):(this._storeObjectUrl(t,o),o)}if(typeof this._hass.callWS=="function"){let i=await this._hass.callWS({type:"auth/sign_path",path:t,expires:Br});if(r===this._mediaGeneration&&this.isConnected&&i&&typeof i.path=="string"&&i.path)return this._mediaExpiry.set(t,Date.now()+Br*1e3),this._retriedPaths.delete(t),this._mediaUrls={...this._mediaUrls,[t]:i.path},i.path}return null}catch{return null}}_onImageError(t){!t||this._retriedPaths.has(t)||(this._retriedPaths.add(t),this._enqueueMediaFetch(t,{priority:!0,forceRefresh:!0}))}_onRunSwitch(t){let i=t.target?.value||null;this._selectedRunId=i,this._feedbackText="",this._feedbackKind="",this._teardownMediaLoader(),this._loadJournal(i,!0)}async _onSubmitEntry(t){t.preventDefault();let r=this._payload,i=r?.status_entity_id||this._config.entity,s=this._noteText.trim(),o=r?.labels||{};if(!(!this._hass||!i||!s||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let n=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"add_journal_entry",target:{entity_id:i},service_data:{text:s,category:this._category,attach_snapshot:this._photoMode==="capture",use_latest_snapshot:this._photoMode==="latest"},return_response:!0}),l=(n?.response??n??{}).entry??{},u=String(l.snapshot_status||"");if(this._noteText="",this._photoMode="none",u==="dark_period_flowering_guard"){let d=o.saved_photo_blocked_flower||"Entry saved \u2014 live photo blocked during flowering dark period.";this._feedbackText=d,this._feedbackKind="is-warn",X(d,{host:this,kind:"warning",durationMs:5500})}else if(u==="dark_period_guard"){let d=o.saved_photo_blocked_dark||"Entry saved \u2014 live photo skipped during lights-off.";this._feedbackText=d,this._feedbackKind="is-warn",X(d,{host:this,kind:"warning",durationMs:5500})}else if(u==="captured"){let d=o.saved_with_photo||"Entry & photo saved.";this._feedbackText="",this._feedbackKind="",X(d,{host:this,kind:"success"})}else{let d=o.saved_ok||"Entry saved.";this._feedbackText="",this._feedbackKind="",X(d,{host:this,kind:"success"})}await this._loadJournal(r?.runs?.[0]?.run_id||null,!0)}catch(n){let c=O(n);this._feedbackText=`${o.save_error||"Could not save entry:"} ${c}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDownloadReport(t){let r=this._payload,i=r?.status_entity_id||this._config.entity,s=r?.selected_run,o=r?.labels||{};if(!(!this._hass||!i||!s||this._downloading)){this._downloading=!0,this._feedbackText=o.downloading||"Preparing report\u2026",this._feedbackKind="";try{let n=s.status==="active"?"current":s.run_id,c=await Ot(this._hass,{entityId:i,growboxName:r.growbox||"Growbox",runSelection:n,format:t}),l=(o.downloaded||"Downloaded {filename}").replace("{filename}",c.filename);this._feedbackText="",this._feedbackKind="",X(l,{host:this,kind:"success"})}catch(n){let c=O(n);this._feedbackText=`${o.download_error||"Download failed:"} ${c}`,this._feedbackKind="is-error"}finally{this._downloading=!1}}}_setLightbox(t){if(!this._lightbox){let r=this.shadowRoot?.activeElement||(typeof document<"u"?document.activeElement:null);this._lightboxTrigger=r}this._lightbox=t,this.updateComplete.then(()=>{this.shadowRoot?.querySelector('[data-close-lightbox="true"]')?.focus?.()})}_closeLightbox(){this._lightbox=null;let t=this._lightboxTrigger;this._lightboxTrigger=null,t&&typeof t.focus=="function"&&this.updateComplete.then(()=>t.focus())}_openSnapshotLightbox(t){let i=(this._payload?.snapshots||[])[t];if(!i||!i.image_url)return;this._enqueueMediaFetch(i.image_url,{priority:!0});let o=(this._payload?.labels||{}).day_prefix||"Day",n=Xt(i),c=Ee(i.captured_at,this._resolvedLang());this._setLightbox({path:i.image_url,title:`${o} ${i.run_day} \xB7 ${i.phase_label}`,subtitle:[c,n].filter(Boolean).join(" \xB7 "),snapshotIndex:t})}_openPhotoUrlLightbox(t){if(!t.image_url)return;let i=(this._payload?.snapshots||[]).findIndex(l=>l.image_url===t.image_url);if(i>=0){this._openSnapshotLightbox(i);return}this._enqueueMediaFetch(t.image_url,{priority:!0});let o=(this._payload?.labels||{}).day_prefix||"Day",n=Xt(t),c=Ee(t.timestamp_utc,this._resolvedLang());this._setLightbox({path:t.image_url,title:`${o} ${t.run_day??1} \xB7 ${t.phase_label}`,subtitle:[c,n].filter(Boolean).join(" \xB7 "),snapshotIndex:null})}_openTimelapseLightbox(t){if(!t.timelapse_url)return;this._enqueueMediaFetch(t.timelapse_url,{priority:!0});let r=this._payload?.labels||{};this._setLightbox({path:t.timelapse_url,title:`${r.timelapse_title||"Run Timelapse"} \xB7 ${t.run_id}`,subtitle:`${t.snapshot_count} ${r.photos_unit||"photos"}`,snapshotIndex:null})}_stepLightbox(t){let r=this._lightbox,i=this._payload?.snapshots||[];if(!r||r.snapshotIndex==null||i.length<2)return;let s=(r.snapshotIndex+t+i.length)%i.length;this._openSnapshotLightbox(s)}_runOptionLabel(t,r){let i=t.status==="active"?r.status_active||"Active":r.status_completed||"Archived",s=t.run_name?` \u2014 ${t.run_name}`:"";return`${t.run_id}${s} (${i} \xB7 ${t.total_days} d)`}_renderComposer(t,r){let i=t.categories||[],s=!!t.can_capture_snapshot_now,o=!!t.has_camera,n=!!t.has_latest_snapshot,c=t.status_entity_id||this._config.entity,l=this._submitting||!this._noteText.trim()||!c;return p`
      <form class="jr-composer" @submit=${this._onSubmitEntry}>
        <div class="jr-cat-pills" role="group" aria-label=${r.category_label||"Category"}>
          ${i.map(u=>{let d=Gr[u.id]||"#607d8b",h=this._category===u.id;return p`
              <button
                type="button"
                class="jr-cat-pill ${h?"is-selected":""}"
                style="--cat-color: ${d}"
                data-journal-cat=${u.id}
                aria-pressed=${h?"true":"false"}
                @click=${()=>{this._category=u.id}}
              >
                <span class="jr-dot"></span>
                ${u.label}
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
          @input=${u=>{this._noteText=u.target?.value||""}}
        ></textarea>

        <div class="jr-composer-foot">
          <div class="jr-photo-opts">
            ${s?p`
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
                  `:f}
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
                `:f}
          </div>

          <button type="submit" class="jr-submit-btn" ?disabled=${l}>
            ${this._submitting?r.saving||"Saving\u2026":r.add_btn||"Add entry"}
          </button>
        </div>
      </form>
    `}_renderGallery(t,r,i){if(!r.length&&!t.timelapse_url)return f;let s=i.day_prefix||"Day";return p`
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
              `:f}
        </div>
        ${r.length?p`
              <div class="jr-strip">
                ${r.map((o,n)=>{let c=o.image_url?this._mediaUrls[o.image_url]:null,l=Xt(o);return p`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-snap-idx=${String(n)}
                      data-media-path=${o.image_url||f}
                      @click=${()=>this._openSnapshotLightbox(n)}
                    >
                      ${c?p`<img
                            class="jr-thumb-img"
                            src=${c}
                            alt=${`${s} ${o.run_day} ${o.phase_label}`}
                            @error=${()=>this._onImageError(o.image_url)}
                          />`:p`<div class="jr-thumb-placeholder">📷 …</div>`}
                      <div class="jr-thumb-meta">
                        <strong>${s} ${o.run_day}</strong> · ${o.phase_label}
                      </div>
                      ${l?p`<div class="jr-thumb-meta">${l}</div>`:f}
                    </button>
                  `})}
              </div>
            `:f}
      </div>
    `}_renderTimelineItem(t,r){let i=this._resolvedLang(),s=Ee(t.timestamp_utc,i),o=r.day_prefix||"Day",n=Xt(t),c=t.image_url?this._mediaUrls[t.image_url]:null;if(t.kind==="phase"){let u=t.duration_days!=null?`${t.duration_days} ${r.days_unit||"d"}`:r.phase_ongoing||"ongoing";return p`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">🌱 ${t.phase_label} · ${u}</span>
              <span>${s}</span>
            </div>
            ${t.custom_recipe_name?p`<div class="jr-climate-line">
                  ${r.recipe_label||"Recipe"}: ${t.custom_recipe_name}
                </div>`:f}
          </div>
        </div>
      `}if(t.kind==="snapshot")return p`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                📷 ${o} ${t.run_day??1} · ${t.phase_label}
              </span>
              <span>${s}</span>
            </div>
            ${n?p`<div class="jr-climate-line">${n}</div>`:f}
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
              `:f}
        </div>
      `;let l=Gr[t.category||"note"]||"#607d8b";return p`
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
            <span>${s}</span>
          </div>
          <div class="jr-item-text">${t.text}</div>
          ${n?p`<div class="jr-climate-line">${n}</div>`:f}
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
            `:f}
      </div>
    `}_renderLightbox(t){let r=this._lightbox;if(!r)return f;let i=this._payload?.snapshots||[],s=r.snapshotIndex!=null&&i.length>1;return p`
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
              ${r.subtitle?p`<div class="jr-lightbox-sub">${r.subtitle}</div>`:f}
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
          ${s?p`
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
              `:f}
        </div>
      </div>
    `}render(){let t=this._payload,r=t?.labels||{},i=this._config.show_header!==!1;if(this._error)return p`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;if(!t)return p`<ha-card><div class="jr-empty">${r.loading||"Loading journal\u2026"}</div></ha-card>`;if(!t.found||!t.selected_run)return p`
        <ha-card>
          <div class="jr-empty">
            ${t.empty_message||r.empty_no_growbox||"No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;let s=t.selected_run,o=t.runs||[s],n=t.timeline||[],c=this._filter==="all"?n:n.filter(d=>d.kind===this._filter),l=this._newestFirst?c:[...c].reverse(),u=this._downloading||!(t.status_entity_id||this._config.entity);return p`
      <ha-card>
        ${i?p`
              <div class="jr-header">
                <div class="jr-title">
                  📓 ${r.title||"Grow Journal & Timeline"} · ${t.growbox}
                </div>
              </div>
            `:f}

        <div class="jr-toolbar">
          <select
            class="jr-select kc-select"
            id="jr-run-select"
            aria-label=${r.run_switcher_label||"Select grow run"}
            .value=${s.run_id}
            @change=${this._onRunSwitch}
          >
            ${o.map(d=>p`
                <option value=${d.run_id} ?selected=${d.run_id===s.run_id}>
                  ${this._runOptionLabel(d,r)}
                </option>
              `)}
          </select>

          <div class="jr-dl-group">
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="markdown"
              ?disabled=${u}
              @click=${()=>this._onDownloadReport("markdown")}
            >
              ⬇ MD
            </button>
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="json"
              ?disabled=${u}
              @click=${()=>this._onDownloadReport("json")}
            >
              ⬇ JSON
            </button>
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="csv"
              ?disabled=${u}
              @click=${()=>this._onDownloadReport("csv")}
            >
              ⬇ CSV
            </button>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${s.status==="active"?"is-active-run":""}">
            ${s.status==="active"?`\u25CF ${s.active_phase_label||r.status_active||"Active"}`:`\u2713 ${r.status_completed||"Archived"}`}
          </span>
          <span class="jr-kpi">${r.day_prefix||"Day"} ${s.total_days}</span>
          ${s.flower_days>0?p`<span class="jr-kpi">🌸 ${s.flower_days} ${r.days_unit||"d"}</span>`:f}
          <span class="jr-kpi">⚡ ${s.total_energy_kwh} kWh</span>
          ${s.average_stability_score!=null?p`<span class="jr-kpi">🛡 ${s.average_stability_score}%</span>`:f}
          <span class="jr-kpi">📝 ${s.journal_count}</span>
          <span class="jr-kpi">📷 ${s.snapshot_count}</span>
        </div>

        ${s.status==="active"?this._renderComposer(t,r):f}

        ${this._feedbackText&&(this._feedbackKind==="is-error"||this._feedbackKind==="is-warn")?p`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind==="is-error"?"alert":"status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${()=>{this._feedbackText="",this._feedbackKind=""}}
              >
                ✕
              </button>
            </div>`:this._feedbackText?p`<div class="jr-feedback ${this._feedbackKind}" role="status">
                ${this._feedbackText}
              </div>`:f}

        ${s.notes?p`<div class="jr-run-notes">
              <strong>${r.closing_notes||"Closing notes"}:</strong> ${s.notes}
            </div>`:f}

        ${this._renderGallery(s,t.snapshots||[],r)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${[["all",r.filter_all||"All"],["journal",r.filter_notes||"Notes"],["phase",r.filter_phases||"Phases"],["snapshot",r.filter_photos||"Photos"]].map(([d,h])=>p`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter===d?"is-active":""}"
                  data-filter=${d}
                  aria-pressed=${this._filter===d?"true":"false"}
                  @click=${()=>{this._filter=d}}
                >
                  ${h}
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
    `}};U("kraut-control-journal-card",Pe);Q({type:"kraut-control-journal-card",name:"KrautControl Grow Journal & Photo Timeline",description:"Run switcher, quick-add grow notes with automatic climate context, authenticated camera snapshot gallery, timelapse viewer, and 1-click report downloads.",preview:!0});
