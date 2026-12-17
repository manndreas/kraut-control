// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function q(a,i){typeof customElements<"u"&&!customElements.get(a)&&customElements.define(a,i)}function rt(a){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(i=>i.type===a.type)||window.customCards.push(a))}function pe(a,i){let t=a?.language||i?.locale?.language||i?.language;return typeof t=="string"&&t.trim()?t.trim():void 0}var le=class extends HTMLElement{static async generate(i,t){let e={type:"kraut_control/dashboard_config"},r=pe(i,t);r&&(e.language=r);let s=await t.callWS(e);return i?.title?{...s,title:i.title}:s}},ce=class extends HTMLElement{static async generate(i,t){let e={type:"kraut_control/dashboard_config",view:i?.view||"growbox"};i?.growbox&&(e.growbox=i.growbox);let r=pe(i,t);return r&&(e.language=r),{...await t.callWS(e),...i?.title?{title:i.title}:{},...i?.icon?{icon:i.icon}:{},...i?.path?{path:i.path}:{}}}},de=class extends HTMLElement{static async generate(i,t){let e={type:"kraut_control/dashboard_config",section:i?.section||"cockpit"};i?.growbox&&(e.growbox=i.growbox),i?.room&&(e.room=i.room);let r=pe(i,t);r&&(e.language=r);let s=await t.callWS(e);return typeof i?.column_span=="number"&&Number.isInteger(i.column_span)&&i.column_span>0?{...s,column_span:i.column_span}:s}};q("ll-strategy-dashboard-kraut-control",le);q("ll-strategy-view-kraut-control",ce);q("ll-strategy-section-kraut-control",de);var Jt=globalThis,Xt=Jt.ShadowRoot&&(Jt.ShadyCSS===void 0||Jt.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,he=Symbol(),Ge=new WeakMap,Ht=class{constructor(i,t,e){if(this._$cssResult$=!0,e!==he)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=i,this.t=t}get styleSheet(){let i=this.o,t=this.t;if(Xt&&i===void 0){let e=t!==void 0&&t.length===1;e&&(i=Ge.get(t)),i===void 0&&((this.o=i=new CSSStyleSheet).replaceSync(this.cssText),e&&Ge.set(t,i))}return i}toString(){return this.cssText}},We=a=>new Ht(typeof a=="string"?a:a+"",void 0,he),K=(a,...i)=>{let t=a.length===1?a[0]:i.reduce((e,r,s)=>e+(o=>{if(o._$cssResult$===!0)return o.cssText;if(typeof o=="number")return o;throw Error("Value passed to 'css' function must be a 'css' function result: "+o+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(r)+a[s+1],a[0]);return new Ht(t,a,he)},qe=(a,i)=>{if(Xt)a.adoptedStyleSheets=i.map(t=>t instanceof CSSStyleSheet?t:t.styleSheet);else for(let t of i){let e=document.createElement("style"),r=Jt.litNonce;r!==void 0&&e.setAttribute("nonce",r),e.textContent=t.cssText,a.appendChild(e)}},ue=Xt?a=>a:a=>a instanceof CSSStyleSheet?(i=>{let t="";for(let e of i.cssRules)t+=e.cssText;return We(t)})(a):a;var{is:pi,defineProperty:hi,getOwnPropertyDescriptor:ui,getOwnPropertyNames:gi,getOwnPropertySymbols:mi,getPrototypeOf:fi}=Object,te=globalThis,Ve=te.trustedTypes,_i=Ve?Ve.emptyScript:"",bi=te.reactiveElementPolyfillSupport,Ot=(a,i)=>a,ge={toAttribute(a,i){switch(i){case Boolean:a=a?_i:null;break;case Object:case Array:a=a==null?a:JSON.stringify(a)}return a},fromAttribute(a,i){let t=a;switch(i){case Boolean:t=a!==null;break;case Number:t=a===null?null:Number(a);break;case Object:case Array:try{t=JSON.parse(a)}catch{t=null}}return t}},Ye=(a,i)=>!pi(a,i),Ze={attribute:!0,type:String,converter:ge,reflect:!1,useDefault:!1,hasChanged:Ye};Symbol.metadata??=Symbol("metadata"),te.litPropertyMetadata??=new WeakMap;var gt=class extends HTMLElement{static addInitializer(i){this._$Ei(),(this.l??=[]).push(i)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(i,t=Ze){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(i)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(i,t),!t.noAccessor){let e=Symbol(),r=this.getPropertyDescriptor(i,e,t);r!==void 0&&hi(this.prototype,i,r)}}static getPropertyDescriptor(i,t,e){let{get:r,set:s}=ui(this.prototype,i)??{get(){return this[t]},set(o){this[t]=o}};return{get:r,set(o){let n=r?.call(this);s?.call(this,o),this.requestUpdate(i,n,e)},configurable:!0,enumerable:!0}}static getPropertyOptions(i){return this.elementProperties.get(i)??Ze}static _$Ei(){if(this.hasOwnProperty(Ot("elementProperties")))return;let i=fi(this);i.finalize(),i.l!==void 0&&(this.l=[...i.l]),this.elementProperties=new Map(i.elementProperties)}static finalize(){if(this.hasOwnProperty(Ot("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(Ot("properties"))){let t=this.properties,e=[...gi(t),...mi(t)];for(let r of e)this.createProperty(r,t[r])}let i=this[Symbol.metadata];if(i!==null){let t=litPropertyMetadata.get(i);if(t!==void 0)for(let[e,r]of t)this.elementProperties.set(e,r)}this._$Eh=new Map;for(let[t,e]of this.elementProperties){let r=this._$Eu(t,e);r!==void 0&&this._$Eh.set(r,t)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(i){let t=[];if(Array.isArray(i)){let e=new Set(i.flat(1/0).reverse());for(let r of e)t.unshift(ue(r))}else i!==void 0&&t.push(ue(i));return t}static _$Eu(i,t){let e=t.attribute;return e===!1?void 0:typeof e=="string"?e:typeof i=="string"?i.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(i=>this.enableUpdating=i),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(i=>i(this))}addController(i){(this._$EO??=new Set).add(i),this.renderRoot!==void 0&&this.isConnected&&i.hostConnected?.()}removeController(i){this._$EO?.delete(i)}_$E_(){let i=new Map,t=this.constructor.elementProperties;for(let e of t.keys())this.hasOwnProperty(e)&&(i.set(e,this[e]),delete this[e]);i.size>0&&(this._$Ep=i)}createRenderRoot(){let i=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return qe(i,this.constructor.elementStyles),i}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(i=>i.hostConnected?.())}enableUpdating(i){}disconnectedCallback(){this._$EO?.forEach(i=>i.hostDisconnected?.())}attributeChangedCallback(i,t,e){this._$AK(i,e)}_$ET(i,t){let e=this.constructor.elementProperties.get(i),r=this.constructor._$Eu(i,e);if(r!==void 0&&e.reflect===!0){let s=(e.converter?.toAttribute!==void 0?e.converter:ge).toAttribute(t,e.type);this._$Em=i,s==null?this.removeAttribute(r):this.setAttribute(r,s),this._$Em=null}}_$AK(i,t){let e=this.constructor,r=e._$Eh.get(i);if(r!==void 0&&this._$Em!==r){let s=e.getPropertyOptions(r),o=typeof s.converter=="function"?{fromAttribute:s.converter}:s.converter?.fromAttribute!==void 0?s.converter:ge;this._$Em=r;let n=o.fromAttribute(t,s.type);this[r]=n??this._$Ej?.get(r)??n,this._$Em=null}}requestUpdate(i,t,e,r=!1,s){if(i!==void 0){let o=this.constructor;if(r===!1&&(s=this[i]),e??=o.getPropertyOptions(i),!((e.hasChanged??Ye)(s,t)||e.useDefault&&e.reflect&&s===this._$Ej?.get(i)&&!this.hasAttribute(o._$Eu(i,e))))return;this.C(i,t,e)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(i,t,{useDefault:e,reflect:r,wrapped:s},o){e&&!(this._$Ej??=new Map).has(i)&&(this._$Ej.set(i,o??t??this[i]),s!==!0||o!==void 0)||(this._$AL.has(i)||(this.hasUpdated||e||(t=void 0),this._$AL.set(i,t)),r===!0&&this._$Em!==i&&(this._$Eq??=new Set).add(i))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(t){Promise.reject(t)}let i=this.scheduleUpdate();return i!=null&&await i,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[r,s]of this._$Ep)this[r]=s;this._$Ep=void 0}let e=this.constructor.elementProperties;if(e.size>0)for(let[r,s]of e){let{wrapped:o}=s,n=this[r];o!==!0||this._$AL.has(r)||n===void 0||this.C(r,void 0,s,n)}}let i=!1,t=this._$AL;try{i=this.shouldUpdate(t),i?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(e){throw i=!1,this._$EM(),e}i&&this._$AE(t)}willUpdate(i){}_$AE(i){this._$EO?.forEach(t=>t.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(i)),this.updated(i)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(i){return!0}update(i){this._$Eq&&=this._$Eq.forEach(t=>this._$ET(t,this[t])),this._$EM()}updated(i){}firstUpdated(i){}};gt.elementStyles=[],gt.shadowRootOptions={mode:"open"},gt[Ot("elementProperties")]=new Map,gt[Ot("finalized")]=new Map,bi?.({ReactiveElement:gt}),(te.reactiveElementVersions??=[]).push("2.1.2");var ye=globalThis,Qe=a=>a,ee=ye.trustedTypes,Je=ee?ee.createPolicy("lit-html",{createHTML:a=>a}):void 0,ar="$lit$",vt=`lit$${Math.random().toFixed(9).slice(2)}$`,sr="?"+vt,vi=`<${sr}>`,St=document,Ut=()=>St.createComment(""),Bt=a=>a===null||typeof a!="object"&&typeof a!="function",we=Array.isArray,xi=a=>we(a)||typeof a?.[Symbol.iterator]=="function",me=`[ 	
\f\r]`,Kt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,Xe=/-->/g,tr=/>/g,$t=RegExp(`>|${me}(?:([^\\s"'>=/]+)(${me}*=${me}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),er=/'/g,rr=/"/g,or=/^(?:script|style|textarea|title)$/i,$e=a=>(i,...t)=>({_$litType$:a,strings:i,values:t}),p=$e(1),Q=$e(2),Ja=$e(3),mt=Symbol.for("lit-noChange"),m=Symbol.for("lit-nothing"),ir=new WeakMap,kt=St.createTreeWalker(St,129);function nr(a,i){if(!we(a)||!a.hasOwnProperty("raw"))throw Error("invalid template strings array");return Je!==void 0?Je.createHTML(i):i}var yi=(a,i)=>{let t=a.length-1,e=[],r,s=i===2?"<svg>":i===3?"<math>":"",o=Kt;for(let n=0;n<t;n++){let l=a[n],c,h,d=-1,u=0;for(;u<l.length&&(o.lastIndex=u,h=o.exec(l),h!==null);)u=o.lastIndex,o===Kt?h[1]==="!--"?o=Xe:h[1]!==void 0?o=tr:h[2]!==void 0?(or.test(h[2])&&(r=RegExp("</"+h[2],"g")),o=$t):h[3]!==void 0&&(o=$t):o===$t?h[0]===">"?(o=r??Kt,d=-1):h[1]===void 0?d=-2:(d=o.lastIndex-h[2].length,c=h[1],o=h[3]===void 0?$t:h[3]==='"'?rr:er):o===rr||o===er?o=$t:o===Xe||o===tr?o=Kt:(o=$t,r=void 0);let g=o===$t&&a[n+1].startsWith("/>")?" ":"";s+=o===Kt?l+vi:d>=0?(e.push(c),l.slice(0,d)+ar+l.slice(d)+vt+g):l+vt+(d===-2?n:g)}return[nr(a,s+(a[t]||"<?>")+(i===2?"</svg>":i===3?"</math>":"")),e]},Gt=class a{constructor({strings:i,_$litType$:t},e){let r;this.parts=[];let s=0,o=0,n=i.length-1,l=this.parts,[c,h]=yi(i,t);if(this.el=a.createElement(c,e),kt.currentNode=this.el.content,t===2||t===3){let d=this.el.content.firstChild;d.replaceWith(...d.childNodes)}for(;(r=kt.nextNode())!==null&&l.length<n;){if(r.nodeType===1){if(r.hasAttributes())for(let d of r.getAttributeNames())if(d.endsWith(ar)){let u=h[o++],g=r.getAttribute(d).split(vt),f=/([.?@])?(.*)/.exec(u);l.push({type:1,index:s,name:f[2],strings:g,ctor:f[1]==="."?_e:f[1]==="?"?be:f[1]==="@"?ve:Pt}),r.removeAttribute(d)}else d.startsWith(vt)&&(l.push({type:6,index:s}),r.removeAttribute(d));if(or.test(r.tagName)){let d=r.textContent.split(vt),u=d.length-1;if(u>0){r.textContent=ee?ee.emptyScript:"";for(let g=0;g<u;g++)r.append(d[g],Ut()),kt.nextNode(),l.push({type:2,index:++s});r.append(d[u],Ut())}}}else if(r.nodeType===8)if(r.data===sr)l.push({type:2,index:s});else{let d=-1;for(;(d=r.data.indexOf(vt,d+1))!==-1;)l.push({type:7,index:s}),d+=vt.length-1}s++}}static createElement(i,t){let e=St.createElement("template");return e.innerHTML=i,e}};function Et(a,i,t=a,e){if(i===mt)return i;let r=e!==void 0?t._$Co?.[e]:t._$Cl,s=Bt(i)?void 0:i._$litDirective$;return r?.constructor!==s&&(r?._$AO?.(!1),s===void 0?r=void 0:(r=new s(a),r._$AT(a,t,e)),e!==void 0?(t._$Co??=[])[e]=r:t._$Cl=r),r!==void 0&&(i=Et(a,r._$AS(a,i.values),r,e)),i}var fe=class{constructor(i,t){this._$AV=[],this._$AN=void 0,this._$AD=i,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(i){let{el:{content:t},parts:e}=this._$AD,r=(i?.creationScope??St).importNode(t,!0);kt.currentNode=r;let s=kt.nextNode(),o=0,n=0,l=e[0];for(;l!==void 0;){if(o===l.index){let c;l.type===2?c=new Wt(s,s.nextSibling,this,i):l.type===1?c=new l.ctor(s,l.name,l.strings,this,i):l.type===6&&(c=new xe(s,this,i)),this._$AV.push(c),l=e[++n]}o!==l?.index&&(s=kt.nextNode(),o++)}return kt.currentNode=St,r}p(i){let t=0;for(let e of this._$AV)e!==void 0&&(e.strings!==void 0?(e._$AI(i,e,t),t+=e.strings.length-2):e._$AI(i[t])),t++}},Wt=class a{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(i,t,e,r){this.type=2,this._$AH=m,this._$AN=void 0,this._$AA=i,this._$AB=t,this._$AM=e,this.options=r,this._$Cv=r?.isConnected??!0}get parentNode(){let i=this._$AA.parentNode,t=this._$AM;return t!==void 0&&i?.nodeType===11&&(i=t.parentNode),i}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(i,t=this){i=Et(this,i,t),Bt(i)?i===m||i==null||i===""?(this._$AH!==m&&this._$AR(),this._$AH=m):i!==this._$AH&&i!==mt&&this._(i):i._$litType$!==void 0?this.$(i):i.nodeType!==void 0?this.T(i):xi(i)?this.k(i):this._(i)}O(i){return this._$AA.parentNode.insertBefore(i,this._$AB)}T(i){this._$AH!==i&&(this._$AR(),this._$AH=this.O(i))}_(i){this._$AH!==m&&Bt(this._$AH)?this._$AA.nextSibling.data=i:this.T(St.createTextNode(i)),this._$AH=i}$(i){let{values:t,_$litType$:e}=i,r=typeof e=="number"?this._$AC(i):(e.el===void 0&&(e.el=Gt.createElement(nr(e.h,e.h[0]),this.options)),e);if(this._$AH?._$AD===r)this._$AH.p(t);else{let s=new fe(r,this),o=s.u(this.options);s.p(t),this.T(o),this._$AH=s}}_$AC(i){let t=ir.get(i.strings);return t===void 0&&ir.set(i.strings,t=new Gt(i)),t}k(i){we(this._$AH)||(this._$AH=[],this._$AR());let t=this._$AH,e,r=0;for(let s of i)r===t.length?t.push(e=new a(this.O(Ut()),this.O(Ut()),this,this.options)):e=t[r],e._$AI(s),r++;r<t.length&&(this._$AR(e&&e._$AB.nextSibling,r),t.length=r)}_$AR(i=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);i!==this._$AB;){let e=Qe(i).nextSibling;Qe(i).remove(),i=e}}setConnected(i){this._$AM===void 0&&(this._$Cv=i,this._$AP?.(i))}},Pt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(i,t,e,r,s){this.type=1,this._$AH=m,this._$AN=void 0,this.element=i,this.name=t,this._$AM=r,this.options=s,e.length>2||e[0]!==""||e[1]!==""?(this._$AH=Array(e.length-1).fill(new String),this.strings=e):this._$AH=m}_$AI(i,t=this,e,r){let s=this.strings,o=!1;if(s===void 0)i=Et(this,i,t,0),o=!Bt(i)||i!==this._$AH&&i!==mt,o&&(this._$AH=i);else{let n=i,l,c;for(i=s[0],l=0;l<s.length-1;l++)c=Et(this,n[e+l],t,l),c===mt&&(c=this._$AH[l]),o||=!Bt(c)||c!==this._$AH[l],c===m?i=m:i!==m&&(i+=(c??"")+s[l+1]),this._$AH[l]=c}o&&!r&&this.j(i)}j(i){i===m?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,i??"")}},_e=class extends Pt{constructor(){super(...arguments),this.type=3}j(i){this.element[this.name]=i===m?void 0:i}},be=class extends Pt{constructor(){super(...arguments),this.type=4}j(i){this.element.toggleAttribute(this.name,!!i&&i!==m)}},ve=class extends Pt{constructor(i,t,e,r,s){super(i,t,e,r,s),this.type=5}_$AI(i,t=this){if((i=Et(this,i,t,0)??m)===mt)return;let e=this._$AH,r=i===m&&e!==m||i.capture!==e.capture||i.once!==e.once||i.passive!==e.passive,s=i!==m&&(e===m||r);r&&this.element.removeEventListener(this.name,this,e),s&&this.element.addEventListener(this.name,this,i),this._$AH=i}handleEvent(i){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,i):this._$AH.handleEvent(i)}},xe=class{constructor(i,t,e){this.element=i,this.type=6,this._$AN=void 0,this._$AM=t,this.options=e}get _$AU(){return this._$AM._$AU}_$AI(i){Et(this,i)}};var wi=ye.litHtmlPolyfillSupport;wi?.(Gt,Wt),(ye.litHtmlVersions??=[]).push("3.3.3");var lr=(a,i,t)=>{let e=t?.renderBefore??i,r=e._$litPart$;if(r===void 0){let s=t?.renderBefore??null;e._$litPart$=r=new Wt(i.insertBefore(Ut(),s),s,void 0,t??{})}return r._$AI(a),r};var ke=globalThis,U=class extends gt{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let i=super.createRenderRoot();return this.renderOptions.renderBefore??=i.firstChild,i}update(i){let t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(i),this._$Do=lr(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return mt}};U._$litElement$=!0,U.finalized=!0,ke.litElementHydrateSupport?.({LitElement:U});var $i=ke.litElementPolyfillSupport;$i?.({LitElement:U});(ke.litElementVersions??=[]).push("4.2.2");function B(a,i="Unknown error"){if(a instanceof Error)return a.message.trim()||a.name||i;if(typeof a=="string")return a.trim()||i;if(a&&typeof a=="object"){let t=a;if(typeof t.message=="string"&&t.message.trim())return t.message.trim();let e=t.error;if(e&&typeof e=="object"){let r=e.message;if(typeof r=="string"&&r.trim())return r.trim()}if(typeof e=="string"&&e.trim())return e.trim();if(typeof t.code=="string"&&t.code.trim())return t.code.trim();try{let r=JSON.stringify(a);if(r&&r!=="{}")return r}catch{}}return i}var it=K`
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
`,It=K`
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
`,xt=K`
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
`,dt=K`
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
`;var cr="kc-fallback-toast",Ft=null;function ki(){return typeof document>"u"?!1:!!document.querySelector("home-assistant")}function Si(){Ft!==null&&(clearTimeout(Ft),Ft=null),typeof document<"u"&&document.getElementById(cr)?.remove()}function Ci(a,i,t){if(typeof document>"u"||!document.body)return;Si();let e=document.createElement("div");e.id=cr,e.className=`kc-fallback-toast is-${i}`,e.setAttribute("role","status"),e.setAttribute("aria-live","polite"),e.textContent=a;let r=i==="success"?"var(--success-color, #2e7d32)":i==="warning"?"var(--warning-color, #ed6c02)":i==="error"?"var(--error-color, #d32f2f)":"var(--primary-color, #03a9f4)";e.style.cssText=["position: fixed","bottom: 20px","left: 50%","transform: translateX(-50%)","z-index: 9999","max-width: min(92vw, 460px)","padding: 10px 16px","border-radius: 10px","background: var(--card-background-color, #1f242c)","color: var(--primary-text-color, #f5f5f5)",`border-left: 4px solid ${r}`,"box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28)","font-size: 0.875rem","line-height: 1.4","pointer-events: auto"].join("; "),document.body.appendChild(e),t>0&&typeof setTimeout=="function"&&(Ft=setTimeout(()=>{Ft=null,e.remove()},t),Ft.unref?.())}function ot(a,i={}){let t=String(a??"").trim();if(!t)return;let e=typeof i.durationMs=="number"&&i.durationMs>=0?i.durationMs:4e3,r=i.kind??"info",s=()=>typeof CustomEvent>"u"?null:new CustomEvent("hass-notification",{bubbles:!0,composed:!0,detail:{message:t,duration:e}}),o=!1,n=i.host;if(n&&typeof n.dispatchEvent=="function"){let l=s();l&&(n.dispatchEvent(l),typeof Node<"u"&&n instanceof Node&&n.isConnected&&(o=!0))}if(!o&&typeof window<"u"&&typeof window.dispatchEvent=="function"){let l=s();l&&window.dispatchEvent(l)}!i.disableFallback&&!ki()&&Ci(t,r,e)}var dr={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},ur={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"},csv:{ext:"csv",mimeType:"text/csv;charset=utf-8"}};function pr(a){let i=String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0];return dr[i]||dr.en}function hr(a){return String(a||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function Mi(a,i="current",t="markdown",e=new Date){let s=ur[t==="json"||t==="csv"?t:"markdown"],o=e.toISOString().slice(0,10),n=hr(a),l=hr(i);return`kraut-control-${n}-${l}-${o}.${s.ext}`}function Li(a,i="markdown"){let t=a,e=t?.response??t??{},r=i==="json"||i==="csv"?i:"markdown",s=ur[r],o="";return r==="markdown"?o=String(e.content??e.markdown??""):r==="csv"?o=String(e.content??e.csv??""):o=`${JSON.stringify(e,null,2)}
`,{content:o,mimeType:s.mimeType,ext:s.ext}}function Ti({content:a,mimeType:i,filename:t}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let e=new Blob([a],{type:i}),r=URL.createObjectURL(e);try{let s=document.createElement("a");s.href=r,s.download=t,s.rel="noopener",s.style.display="none",document.body?.appendChild?.(s),s.click(),s.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(r),1e3):URL.revokeObjectURL?.(r)}}async function Ce(a,{entityId:i,growboxName:t="Growbox",runSelection:e="current",format:r="markdown"}){if(!a||typeof a.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!i)throw new Error("Missing growbox status entity");let s=r==="json"||r==="csv"?r:"markdown",o=String(e||"current").trim(),n=o==="latest"||o==="all"||/^run-\d+$/i.test(o)?o:"current",l=await a.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:i},service_data:{run_selection:n,format:s,include_statistics:!0,include_timelapse:!1,save_to_file:!1},return_response:!0}),c=Li(l,s),h=Mi(t,n,s);return Ti({content:c.content,mimeType:c.mimeType,filename:h}),{filename:h,bytes:c.content.length}}var Se=class extends U{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=[it,It,dt,K`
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
    `]}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){let e=this._langKey;this._hass=t;let r=this._resolvedLang();r!==e&&(this._langKey=r),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let r=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;r?.found&&r.status_entity_id?(this._resolvedEntity=r.status_entity_id,this._hydrateRetryAfterMs=0,!this._resolvedName&&r.growbox&&(this._resolvedName=r.growbox)):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}async _handleDownload(t){let e=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!e)return;let r=pr(this._resolvedLang());this._busy=!0,this._statusText=r.busy,this._statusKind="";try{let s=await Ce(this._hass,{entityId:e,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:t}),o=r.done.replace("{filename}",s.filename);this._statusText="",this._statusKind="",ot(o,{host:this,kind:"success"})}catch(s){let o=B(s);this._statusText=`${r.error} ${o}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(t){let r=t.target?.value;(r==="current"||r==="latest"||r==="all")&&(this._scope=r)}render(){let t=pr(this._langKey),e=!!(this._config.entity||this._resolvedEntity),r=this._busy||!e;return p`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${t.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select kc-select"
            aria-label=${t.scope_label}
            ?disabled=${r}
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
              ?disabled=${r}
              @click=${()=>this._handleDownload("markdown")}
            >
              ⬇ ${t.btn_markdown}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="json"
              ?disabled=${r}
              @click=${()=>this._handleDownload("json")}
            >
              ⬇ ${t.btn_json}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="csv"
              ?disabled=${r}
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
            </div>`:this._statusText?p`<div class="dl-status" role="status">${this._statusText}</div>`:m}
      </ha-card>
    `}};q("kraut-control-report-download-card",Se);rt({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, CSV).",preview:!0});var Me=class extends U{constructor(){super();this._pinned=!1;this._outsideListening=!1;this._onDocPointerDown=t=>{(typeof t.composedPath=="function"?t.composedPath():[]).includes(this)||this._close()};this._onKeyDown=t=>{t.key==="Escape"&&this._open&&(t.stopPropagation(),this._close())};this.text="",this.label="",this.position="top",this._open=!1}static{this.styles=K`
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
  `}static{this.properties={text:{type:String},label:{type:String},position:{type:String},_open:{state:!0}}}disconnectedCallback(){super.disconnectedCallback(),this._removeGlobalListeners()}_addGlobalListeners(){this._outsideListening||typeof document>"u"||(this._outsideListening=!0,document.addEventListener("pointerdown",this._onDocPointerDown,!0),document.addEventListener("keydown",this._onKeyDown,!0))}_removeGlobalListeners(){!this._outsideListening||typeof document>"u"||(this._outsideListening=!1,document.removeEventListener("pointerdown",this._onDocPointerDown,!0),document.removeEventListener("keydown",this._onKeyDown,!0))}_openTip(){this.text&&(this._open=!0,this._addGlobalListeners())}_close(){this._pinned=!1,this._open=!1,this._removeGlobalListeners()}_onMouseEnter(){this._openTip()}_onMouseLeave(){this._pinned||this._close()}_onFocus(){this._openTip()}_onBlur(){this._pinned||this._close()}_onToggleClick(t){t.stopPropagation(),this._pinned&&this._open?this._close():(this._pinned=!0,this._openTip())}render(){if(!this.text)return m;let t=this.position==="bottom"?"bottom":"top";return p`
      <button
        type="button"
        class="kc-tip-btn"
        aria-label=${this.label||"Info"}
        aria-expanded=${this._open?"true":"false"}
        aria-describedby=${this._open?"kc-tip-bubble":m}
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
    `}};q("kc-tooltip",Me);var gr={en:{headingFallback:"Controller status",resumeBtn:"Resume Autopilot",resumedToast:"Autopilot resumed",resumeError:"Could not resume Autopilot:",waiting:"Waiting for KrautControl status\u2026",unavailable:"Status unavailable",heldPrefix:"Manual hold:",pausedDevices:"{count} paused",states:{optimal:"Optimal",out_of_range:"Out of target",cooling_passive:"Cooling (passive exhaust)",cooling_active:"Cooling (active)",heating:"Heating",humidifying:"Humidifying",dehumidifying:"Dehumidifying",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Paused (door open)",paused_window_open:"Paused (room window open)",paused_maintenance:"Maintenance pause",inspection_light:"Inspection light active",manual_override:"Manual override hold",advisor_observing:"Advisor observing",standby:"Standby",fault_empty_tank:"Check appliance water tank",emergency_thermal_cutoff:"Emergency thermal light cutoff",emergency_leak_lockout:"Emergency water-leak lockout",unknown:"Unknown",unavailable:"Unavailable"},priorities:{P0:"P0 Safety: Emergency cutoffs (over-temperature, water leak, flowering dark guard) \u2014 highest priority.",P1:"P1 Mold Guard: Botrytis dew-point & high-RH ceiling protection.",P2:"P2 Climate: Active temperature, humidity, and Leaf-VPD regulation.",P3:"P3 Optimization: Passive exhaust, baseline airflow, and CO2 enrichment.",P4:"P4 Convenience: Quiet hours and comfort limits."}},de:{headingFallback:"Regler-Status",resumeBtn:"Autopilot fortsetzen",resumedToast:"Autopilot fortgesetzt",resumeError:"Autopilot konnte nicht fortgesetzt werden:",waiting:"Warte auf KrautControl-Status\u2026",unavailable:"Status nicht verf\xFCgbar",heldPrefix:"Manuelle Haltezeit:",pausedDevices:"{count} pausiert",states:{optimal:"Optimal",out_of_range:"Au\xDFerhalb Zielband",cooling_passive:"K\xFChlung (Passive Abluft)",cooling_active:"K\xFChlung (Aktiv)",heating:"Heizen",humidifying:"Befeuchten",dehumidifying:"Entfeuchten",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Pausiert (Zeltt\xFCr offen)",paused_window_open:"Pausiert (Raumfenster offen)",paused_maintenance:"Wartungspause",inspection_light:"Inspektionslicht aktiv",manual_override:"Manuelle \xDCbersteuerung",advisor_observing:"Advisor beobachtet",standby:"Standby",fault_empty_tank:"Wassertank pr\xFCfen",emergency_thermal_cutoff:"Thermische Licht-Notabschaltung",emergency_leak_lockout:"Not-Aus Wasserleck",unknown:"Unbekannt",unavailable:"Nicht verf\xFCgbar"},priorities:{P0:"P0 Sicherheit: Notabschaltungen (\xDCbertemperatur, Wasserleck, Bl\xFCte-Nachtschutz) \u2014 h\xF6chste Priorit\xE4t.",P1:"P1 Schimmelschutz: Schutz vor Kondensation, Taupunkt-Unterschreitung und Schimmel-Feuchtegrenze.",P2:"P2 Klima: Aktive Temperatur-, Luftfeuchte- und Blatt-VPD-Regelung.",P3:"P3 Optimierung: Passive Abluft, Grundumluft und CO2-Anreicherung.",P4:"P4 Komfort: Nachtruhe und Komfort-Begrenzungen."}}},Ai=new Set(["paused_maintenance","paused_door_open","paused_window_open","manual_override","inspection_light"]);function Ri(a){switch(a){case"optimal":return{tone:"green",icon:"mdi:check-circle-outline"};case"cooling_passive":return{tone:"blue",icon:"mdi:fan"};case"cooling_active":return{tone:"blue",icon:"mdi:snowflake"};case"heating":return{tone:"blue",icon:"mdi:fire"};case"humidifying":return{tone:"blue",icon:"mdi:water-plus"};case"dehumidifying":return{tone:"blue",icon:"mdi:water-minus"};case"pre_dark_purge":return{tone:"blue",icon:"mdi:weather-sunset-down"};case"out_of_range":return{tone:"amber",icon:"mdi:alert-outline"};case"paused_door_open":return{tone:"amber",icon:"mdi:door-open"};case"paused_window_open":return{tone:"amber",icon:"mdi:window-open-variant"};case"paused_maintenance":return{tone:"amber",icon:"mdi:pause-circle-outline"};case"inspection_light":return{tone:"amber",icon:"mdi:flashlight"};case"manual_override":return{tone:"orange",icon:"mdi:hand-back-left-outline"};case"emergency_leak_lockout":return{tone:"red",icon:"mdi:water-alert"};case"emergency_thermal_cutoff":return{tone:"red",icon:"mdi:thermometer-alert"};case"fault_empty_tank":return{tone:"red",icon:"mdi:cup-off-outline"};case"advisor_observing":return{tone:"cyan",icon:"mdi:eye-outline"};default:return{tone:"grey",icon:"mdi:power-standby"}}}function Ei(a){if(typeof a!="string"||!a.trim())return null;let i=/^P([0-4])/i.exec(a.trim());return i?`P${i[1]}`:null}function Pi(a,i){if(!i||!a)return!1;if(Ai.has(a.state))return!0;let t=a.attributes??{};if(t.maintenance_pause_active===!0||t.inspection_light_active===!0||t.manual_override_active===!0)return!0;let e=Number(t.excluded_actuators_count??0);return Number.isFinite(e)&&e>0}function mr(a){return String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0]==="de"?"de":"en"}var Le=class extends U{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._resolvedEntity=null,this._busy=!1,this._error=null,this._stateSig=""}static{this.styles=[it,dt,K`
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
    `]}static{this.properties={_config:{state:!0},_resolvedEntity:{state:!0},_busy:{state:!0},_error:{state:!0},_stateSig:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-status-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,this._error=null,this._syncStateSignature(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){this._hass=t,this._syncStateSignature(),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_entityId(){return this._config.entity||this._resolvedEntity||null}_syncStateSignature(){let t=this._resolvedLang(),e=this._entityId(),r=e&&this._hass?.states?this._hass.states[e]:void 0,s=r?.attributes??{},o=[t,e||"",r?.state??"",String(s.status_reason??""),String(s.active_priority??""),String(s.advisor_recommendation??""),String(s.excluded_actuators_count??""),String(s.maintenance_pause_active??""),String(s.inspection_light_active??""),String(s.manual_override_active??""),Array.isArray(s.manual_override_names)?s.manual_override_names.join(","):""].join("|");o!==this._stateSig&&(this._stateSig=o)}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let r=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;r?.found&&r.status_entity_id?(this._resolvedEntity=r.status_entity_id,this._hydrateRetryAfterMs=0,this._syncStateSignature()):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}_openMoreInfo(){let t=this._entityId();t&&this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}_onBodyKeyDown(t){(t.key==="Enter"||t.key===" ")&&(t.preventDefault(),this._openMoreInfo())}async _onResumeClick(t){t.stopPropagation();let e=this._config.resume_entity;if(!this._hass||!e||this._busy)return;let r=gr[mr(this._resolvedLang())];this._busy=!0,this._error=null;try{typeof this._hass.callService=="function"?await this._hass.callService("button","press",{entity_id:e}):typeof this._hass.callWS=="function"&&await this._hass.callWS({type:"call_service",domain:"button",service:"press",service_data:{entity_id:e}}),ot(r.resumedToast,{host:this,kind:"success"})}catch(s){this._error=`${r.resumeError} ${B(s)}`}finally{this._busy=!1}}_formatStateTitle(t,e){if(typeof this._hass?.formatEntityState=="function")try{let r=this._hass.formatEntityState(t);if(r&&r!==t.state)return r}catch{}return e.states[t.state]||t.state}_buildSubtitle(t,e){let r=t.attributes??{},s=t.state;if(s==="advisor_observing"){let l=String(r.advisor_recommendation??"").trim();if(l)return l}let o=Array.isArray(r.manual_override_names)?r.manual_override_names.map(l=>String(l)).filter(Boolean):[];if(s==="manual_override"&&o.length>0)return`${e.heldPrefix} ${o.join(", ")}`;let n=String(r.status_reason??"").trim();return n||(s==="unavailable"||s==="unknown"?e.unavailable:"")}render(){let t=gr[mr(this._resolvedLang())],e=this._entityId(),r=e&&this._hass?.states?this._hass.states[e]:void 0;if(!r)return p`
        <ha-card class="tone-grey">
          <div class="st-hint">${t.waiting}</div>
        </ha-card>
      `;let s=r.attributes??{},o=Ri(r.state),n=this._formatStateTitle(r,t),l=this._buildSubtitle(r,t),c=Ei(s.active_priority),h=c&&t.priorities[c]||"",d=Number(s.excluded_actuators_count??0),u=Array.isArray(s.excluded_actuator_names)?s.excluded_actuator_names.map(f=>String(f)).filter(Boolean):[],g=Pi(r,this._config.resume_entity);return p`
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
                        title=${u.join(", ")}
                      >
                        ${t.pausedDevices.replace("{count}",String(d))}
                      </span>
                    `:m}
                ${c?p`
                      <span class="st-prio prio-${c.toLowerCase()}">
                        ${c}
                        ${h?p`<kc-tooltip
                              label=${c}
                              text=${h}
                            ></kc-tooltip>`:m}
                      </span>
                    `:m}
              </span>
            </div>

            ${l?p`<div class="st-reason">${l}</div>`:m}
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
            `:m}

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
            `:m}
      </ha-card>
    `}};q("kraut-control-status-card",Le);rt({type:"kraut-control-status-card",name:"KrautControl Controller Status",description:"Multi-line growbox controller status card with semantic accent bar, P0\u2013P4 priority context, and direct Resume Autopilot action.",preview:!0});var Ii=6e4;function Fi(a,i){let t=i.trim();if(!t)return a||"/";if(t.startsWith("/"))return t;let r=(a||"").replace(/\/+$/,"").split("/").filter(Boolean);return r.length>=2?`/${r.slice(0,-1).join("/")}/${t}`:r.length===1?`/${r[0]}/${t}`:`/${t}`}function ji(a){let i=a.labels??{},t=Math.max(1,Number(a.run_day??1)),e=Math.max(0,Number(a.snapshot_count??0)),r=Math.max(0,Number(a.journal_count??0)),s=[(i.day_count??"Day {count}").replace("{count}",String(t))];if(a.has_camera||e>0){let n=e===1?i.photo_singular??"{count} photo":i.photo_plural??"{count} photos";s.push(n.replace("{count}",String(e)))}let o=r===1?i.note_singular??"{count} note":i.note_plural??"{count} notes";return s.push(o.replace("{count}",String(r))),s.join(" \xB7 ")}function Di(a){let i=a.labels??{},t=Math.max(0,Number(a.devices_total??0)),e=Math.max(0,Number(a.devices_active??0)),r=Math.max(0,Number(a.devices_paused??0));if(t===0)return i.no_devices??"Offsets & tuning";let s=(i.active_count??"{count} active").replace("{count}",String(e)),o=(i.paused_count??"{count} paused").replace("{count}",String(r));return`${s} \xB7 ${o}`}var Te=class extends U{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[it,xt,dt,K`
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
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-nav-card",journal_path:"growbox-journal",devices_path:"growbox-devices"}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){let t=setInterval(()=>{typeof document<"u"&&document.visibilityState==="hidden"||(this._lastFetchKey="",this._maybeRefresh())},Ii);typeof t=="object"&&t!==null&&"unref"in t&&t.unref?.(),this._timerId=t}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",s=this._hass?.states,o=this._data?.status_entity_id||r,n=this._data?.run_day_entity_id||"",l=this._data?.phase_entity_id||"",c=o&&s?s[o]:void 0,h=c?`${c.state}|${String(c.attributes?.excluded_actuators_count??"")}|${String(c.attributes?.manual_override_active??"")}|${c.last_updated??""}`:"",d=n&&s?s[n]?.state??"":"",u=l&&s?s[l]?.state??"":"",g=(this._data?.actuator_entity_ids??[]).map(f=>s?s[f]?.state??"":"").join(",");return`${t}|${e}|${r}|${h}|${d}|${u}|${g}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let r={type:"kraut_control/nav_summary",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let s=await this._hass.callWS(r);if(e!==this._fetchSeq)return;this._data=s,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(r){if(e!==this._fetchSeq)return;this._error=B(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_navigate(t){if(!t||typeof window>"u")return;let e=Fi(window.location?.pathname??"",t);window.history&&typeof window.history.pushState=="function"&&window.history.pushState(null,"",e),window.dispatchEvent(new CustomEvent("location-changed",{detail:{replace:!1}}))}render(){if(this._error)return p`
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
      `;let t=this._data,e=this._config.journal_path,r=this._config.devices_path,s=this._config.show_devices!==!1&&!!r,o=Number(t?.devices_paused??0),n=Number(t?.devices_fault??0),l=t?ji(t):this._lbl("loading","Loading\u2026"),c=t?Di(t):this._lbl("loading","Loading\u2026"),h=n>0?"is-danger":o>0?"is-warn":"";return p`
      <ha-card>
        <div class="nav-list">
          ${e?p`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="journal"
                  @click=${()=>this._navigate(e)}
                >
                  <span class="nav-icon-wrap is-journal" aria-hidden="true">
                    <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("journal_title","Journal & History")}
                    </span>
                    <span class="nav-sub">${l}</span>
                  </span>
                  <span class="nav-right" aria-hidden="true">
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                    ></ha-icon>
                  </span>
                </button>
              `:m}
          ${s?p`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="devices"
                  @click=${()=>this._navigate(r)}
                >
                  <span
                    class="nav-icon-wrap ${h}"
                    aria-hidden="true"
                  >
                    <ha-icon icon="mdi:devices"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("devices_title","Devices & Control")}
                    </span>
                    <span class="nav-sub">${c}</span>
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
                          `:m}
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                      aria-hidden="true"
                    ></ha-icon>
                  </span>
                </button>
              `:m}
        </div>
      </ha-card>
    `}};q("kraut-control-nav-card",Te);rt({type:"kraut-control-nav-card",name:"KrautControl Subview Navigation",description:"Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, and pause counters.",preview:!0});var ft=400,pt=160,_r=90,Ni=300*1e3,zi={"6h":6,"24h":24,"7d":168},fr={vpd:"#0ea5e9",temp:"#f59e0b",rh:"#3b82f6"};function Vt(a){if(typeof a=="number")return Number.isFinite(a)?Math.abs(a)<1e12?a*1e3:a:null;if(typeof a=="string"){let i=a.trim();if(!i)return null;let t=Number(i);if(Number.isFinite(t))return Math.abs(t)<1e12?t*1e3:t;let e=Date.parse(i);return Number.isFinite(e)?e:null}return null}function jt(a){if(typeof a=="number")return Number.isFinite(a)?a:null;if(typeof a=="string"){let i=a.trim();if(!i||i==="unknown"||i==="unavailable"||i==="none")return null;let t=Number(i);return Number.isFinite(t)?t:null}return null}function Hi(a,i){if(!a||typeof a!="object")return[];let t=a[i];if(!Array.isArray(t))return[];let e=[];for(let s of t){if(!s||typeof s!="object")continue;let o=s,n="s"in o?o.s:o.state,l=jt(n);if(l===null)continue;let c=o.lu??o.lc??o.last_updated??o.last_changed??null,h=Vt(c);h!==null&&e.push({t:h,v:l})}e.sort((s,o)=>s.t-o.t);let r=[];for(let s of e)r.length>0&&r[r.length-1].t===s.t?r[r.length-1]=s:r.push(s);return r}function Oi(a,i){if(!a||typeof a!="object")return[];let t=a[i];if(!Array.isArray(t))return[];let e=[];for(let r of t){if(!r||typeof r!="object")continue;let s=r,o=Vt(s.start??s.end??null);if(o===null)continue;let n=jt(s.mean),l=jt(s.state),c=n??l;if(c===null)continue;let h={t:o,v:c},d=jt(s.min),u=jt(s.max);d!==null&&u!==null&&(h.min=Math.min(d,c),h.max=Math.max(u,c)),e.push(h)}return e.sort((r,s)=>r.t-s.t),e}function Ki(a,i=_r){if(a.length<=i*2||i<2)return[...a];let t=a[0],e=a[a.length-1],r=a.length-2,s=Math.max(1,i-1),o=r/s,n=[t];for(let l=0;l<s;l++){let c=1+Math.floor(l*o),h=Math.min(a.length-1,1+Math.floor((l+1)*o));if(c>=h)continue;let d=c,u=c;for(let g=c+1;g<h;g++)a[g].v<a[d].v&&(d=g),a[g].v>a[u].v&&(u=g);d===u?n.push(a[d]):d<u?n.push(a[d],a[u]):n.push(a[u],a[d])}return n.push(e),n}function Ui(a,i,t){if(!t||i<=a)return[];if(Array.isArray(t.dark_intervals)){let h=[];for(let d of t.dark_intervals){if(!Array.isArray(d)||d.length<2)continue;let u=Vt(d[0]),g=Vt(d[1]);if(u===null||g===null||g<=u)continue;let f=Math.max(u,a),b=Math.min(g,i);b>f&&h.push({startMs:f,endMs:b})}return h.sort((d,u)=>d.startMs-u.startMs),h}let e=t.photoperiod;if(!e)return[];if(e.mode==="continuous_dark"||e.hours_on<=0)return[{startMs:a,endMs:i}];if(e.mode==="continuous_light"||e.hours_on>=24)return[];let r=864e5,s=(e.tz_offset_minutes??0)*6e4,o=(e.lights_on_minutes%1440+1440)%1440*6e4,n=Math.max(0,Math.min(24,e.hours_on))*36e5,l=Math.floor((a+s)/r)*r-s-r,c=[];for(let h=l;h<=i+r;h+=r){let d=h+o,u=d+n,g=d+r,f=Math.max(u,a),b=Math.min(g,i);b>f&&c.push({startMs:f,endMs:b})}return c}function Bi(a,i,t){if(i<=a)return[];let e=[],r=a;for(let s of t){let o=Math.max(s.startMs,a),n=Math.min(s.endMs,i);n<=o||(o>r&&e.push({startMs:r,endMs:o,isDark:!1}),e.push({startMs:o,endMs:n,isDark:!0}),r=Math.max(r,n))}return r<i&&e.push({startMs:r,endMs:i,isDark:!1}),e}function Gi(a,i){for(let t of i)if(a>=t.startMs&&a<=t.endMs)return!0;return!1}function Wi(a){if(!Number.isFinite(a)||a<=0)return 1;let t=10**Math.floor(Math.log10(a)),e=a/t,r=1;return e<=1?r=1:e<=2?r=2:e<=2.5?r=2.5:e<=5?r=5:r=10,r*t}function qi(a,i,t){let e=[];for(let g of i)e.push(g.v),g.min!==void 0&&e.push(g.min),g.max!==void 0&&e.push(g.max);if(t&&(a==="vpd"&&t.vpd_kpa?e.push(t.vpd_kpa[0],t.vpd_kpa[1]):a==="temp"?e.push(t.day_temp_c[0],t.day_temp_c[1],t.night_temp_c[0],t.night_temp_c[1]):a==="rh"&&e.push(t.rh_pct[0],t.rh_pct[1],t.hard_max_rh_pct)),e.length===0)return a==="vpd"?{min:.4,max:1.8,ticks:[.4,.8,1.2,1.6]}:a==="temp"?{min:18,max:28,ticks:[18,20,22,24,26,28]}:{min:40,max:80,ticks:[40,50,60,70,80]};let r=Math.min(...e),s=Math.max(...e),o=a==="vpd"?.6:a==="temp"?6:20;if(s-r<o){let g=(r+s)/2;r=g-o/2,s=g+o/2}let n=(s-r)*.12;r-=n,s+=n,a==="vpd"?r=Math.max(0,r):a==="rh"&&(r=Math.max(0,r),s=Math.min(100,s));let l=Wi((s-r)/4),c=a==="vpd"||a==="rh"?Math.max(0,Math.floor(r/l)*l):Math.floor(r/l)*l,h=a==="rh"?Math.min(100,Math.ceil(s/l)*l):Math.ceil(s/l)*l,d=[],u=a==="vpd"?2:1;for(let g=c;g<=h+l*.001;g+=l){let f=Number(g.toFixed(u));if((d.length===0||d[d.length-1]!==f)&&d.push(f),d.length>8)break}return{min:d[0]??c,max:d[d.length-1]??h,ticks:d}}function Vi(a,i){if(a.length===0)return-1;let t=0,e=a.length-1;for(;t<e;){let r=t+e>>1;a[r].t<i?t=r+1:e=r}if(t>0){let r=Math.abs(a[t-1].t-i),s=Math.abs(a[t].t-i);if(r<=s)return t-1}return t}function Zi(a,i,t,e=!0){if(a===null||!Number.isFinite(a)||!t)return"neutral";let r=null;return i==="vpd"?r=t.vpd_kpa:i==="temp"?r=e?t.day_temp_c:t.night_temp_c:i==="rh"&&(r=t.rh_pct),r?a<r[0]?"below":a>r[1]?"above":"in_range":"neutral"}function Yi(a){if(a&&typeof a=="object"&&a.code==="unknown_command")return!0;let i=B(a).toLowerCase();return i.includes("unknown command")||i.includes("unknown_command")||i.includes("recorder")}function ht(a,i,t){let e=a.toFixed(t);return i.toLowerCase().startsWith("de")?e.replace(".",","):e}function re(a,i,t){return a===null||!Number.isFinite(a)?"\u2014":i==="vpd"?`${ht(a,t,2)} kPa`:i==="temp"?`${ht(a,t,1)} \xB0C`:`${ht(a,t,0)} %`}function qt(a,i,t){return i==="vpd"?`${ht(a[0],t,2)}\u2013${ht(a[1],t,2)} kPa`:i==="temp"?`${ht(a[0],t,1)}\u2013${ht(a[1],t,1)} \xB0C`:`${ht(a[0],t,0)}\u2013${ht(a[1],t,0)} %`}function Qi(a,i,t){let e=t.toLowerCase().startsWith("de")?"de-DE":"en-GB",r=new Date(a);return i==="7d"?new Intl.DateTimeFormat(e,{weekday:"short",day:"numeric"}).format(r):new Intl.DateTimeFormat(e,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(r)}function Ji(a,i,t){let e=t.toLowerCase().startsWith("de")?"de-DE":"en-GB",r=new Date(a);return i==="7d"?new Intl.DateTimeFormat(e,{weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hour12:!1}).format(r):new Intl.DateTimeFormat(e,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(r)}var Ae=class extends U{constructor(){super();this._hass=null;this._lastMetaKey="";this._lastLiveKey="";this._lastSeriesKey="";this._metaSeq=0;this._seriesSeq=0;this._retryAfterMs=0;this._metricChosenByUser=!1;this._timerId=null;this._config={},this._meta=null,this._metric="vpd",this._range="24h",this._series=[];let t=Date.now();this._windowEndMs=t,this._windowStartMs=t-24*36e5,this._loadingMeta=!1,this._loadingSeries=!1,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null,this._liveTick=0}static{this.styles=[it,K`
      ha-card {
        padding: 12px 14px 14px;
        color: var(--primary-text-color);
      }
      .cc-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
      }
      .cc-title {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .cc-title ha-icon {
        --mdc-icon-size: 20px;
        color: var(--primary-color, #03a9f4);
      }
      .cc-tabs {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
        gap: 6px;
        margin-bottom: 10px;
      }
      .cc-tab {
        appearance: none;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        padding: 7px 10px;
        border-radius: var(--kc-radius-m, 10px);
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        color: var(--primary-text-color);
        font-family: inherit;
        cursor: pointer;
        text-align: left;
        transition: border-color 0.15s ease, background-color 0.15s ease;
      }
      .cc-tab:hover {
        background: var(--kc-hover-bg);
      }
      .cc-tab.is-active {
        border-color: var(--cc-accent, var(--primary-color, #03a9f4));
        background: color-mix(
          in srgb,
          var(--cc-accent, var(--primary-color, #03a9f4)) 12%,
          transparent
        );
      }
      .cc-tab-top {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: var(--kc-font-xs, 0.78rem);
        font-weight: 600;
        color: var(--secondary-text-color);
        line-height: 1.2;
      }
      .cc-tab.is-active .cc-tab-top {
        color: var(--primary-text-color);
      }
      .cc-tab-val {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: var(--primary-text-color);
        line-height: 1.25;
      }
      .cc-status-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
        background: var(--secondary-text-color);
      }
      .cc-status-dot.is-in_range {
        background: #22c55e;
      }
      .cc-status-dot.is-above {
        background: #f59e0b;
      }
      .cc-status-dot.is-below {
        background: #3b82f6;
      }
      .cc-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px 10px;
        margin-bottom: 8px;
      }
      .cc-target-summary {
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        line-height: 1.3;
      }
      .cc-ranges {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px;
        border-radius: var(--kc-radius-pill, 999px);
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
      }
      .cc-range-btn {
        appearance: none;
        border: none;
        background: transparent;
        color: var(--secondary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs, 0.78rem);
        font-weight: 600;
        padding: 3px 9px;
        min-height: 26px;
        border-radius: var(--kc-radius-pill, 999px);
        cursor: pointer;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .cc-range-btn:hover {
        color: var(--primary-text-color);
      }
      .cc-range-btn.is-active {
        background: var(--primary-color, #03a9f4);
        color: #fff;
      }
      .cc-chart-shell {
        display: grid;
        grid-template-columns: 42px 1fr;
        grid-template-rows: 168px auto;
        column-gap: 6px;
        row-gap: 4px;
        align-items: stretch;
      }
      .cc-y-axis {
        position: relative;
        height: 168px;
        user-select: none;
      }
      .cc-y-tick {
        position: absolute;
        right: 0;
        transform: translateY(-50%);
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        line-height: 1;
        white-space: nowrap;
      }
      .cc-plot-wrap {
        position: relative;
        height: 168px;
        border-radius: var(--kc-radius-s, 6px);
        overflow: visible;
        touch-action: pan-y;
        cursor: crosshair;
      }
      .cc-plot-svg {
        display: block;
        width: 100%;
        height: 100%;
        border-radius: var(--kc-radius-s, 6px);
        background: color-mix(
          in srgb,
          var(--secondary-background-color, rgba(127, 127, 127, 0.08)) 65%,
          transparent
        );
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
        box-sizing: border-box;
      }
      .cc-x-axis {
        grid-column: 2;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        user-select: none;
        padding: 0 2px;
      }
      .cc-dot-marker {
        position: absolute;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--cc-accent, #0ea5e9);
        border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
        transform: translate(-50%, -50%);
        pointer-events: none;
        z-index: 3;
      }
      .cc-dot-marker.is-live {
        width: 7px;
        height: 7px;
        border-width: 1.5px;
      }
      .cc-tooltip {
        position: absolute;
        top: 6px;
        z-index: 5;
        pointer-events: none;
        min-width: 132px;
        max-width: 196px;
        padding: 7px 9px;
        border-radius: var(--kc-radius-s, 6px);
        background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
        border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
        font-size: var(--kc-font-xs, 0.78rem);
        line-height: 1.35;
        color: var(--primary-text-color);
      }
      .cc-tt-time {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        margin-bottom: 2px;
      }
      .cc-tt-val {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .cc-tt-meta {
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .cc-legend {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 14px;
        margin-top: 8px;
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
      }
      .cc-leg-item {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .cc-swatch {
        width: 11px;
        height: 11px;
        border-radius: 3px;
        display: inline-block;
        flex-shrink: 0;
      }
      .cc-swatch.is-band {
        background: rgba(34, 197, 94, 0.24);
        border: 1px solid rgba(34, 197, 94, 0.65);
      }
      .cc-swatch.is-dark {
        background: rgba(99, 102, 241, 0.18);
        border: 1px solid rgba(99, 102, 241, 0.45);
      }
      .cc-swatch.is-minmax {
        background: color-mix(
          in srgb,
          var(--cc-accent, #0ea5e9) 24%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--cc-accent, #0ea5e9) 55%, transparent);
      }
      .cc-swatch.is-ceil {
        width: 14px;
        height: 0;
        border-radius: 0;
        border-top: 2px dashed rgba(239, 68, 68, 0.85);
      }
      .cc-empty-box {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 14px 12px;
        border-radius: var(--kc-radius-m, 10px);
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));
        font-size: var(--kc-font-s, 0.8125rem);
        color: var(--secondary-text-color);
        line-height: 1.4;
      }
      .cc-empty-box ha-icon {
        --mdc-icon-size: 18px;
        flex-shrink: 0;
      }
      .cc-error {
        font-size: var(--kc-font-s, 0.8125rem);
        color: var(--error-color, #d9534f);
        margin-top: 6px;
      }
    `]}static{this.properties={_config:{state:!0},_meta:{state:!0},_metric:{state:!0},_range:{state:!0},_series:{state:!0},_windowStartMs:{state:!0},_windowEndMs:{state:!0},_loadingMeta:{state:!0},_loadingSeries:{state:!0},_recorderUnavailable:{state:!0},_error:{state:!0},_hoverIdx:{state:!0},_liveTick:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-climate-chart-card",default_metric:"vpd",default_range:"24h",show_header:!0}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){this._timerId=setInterval(()=>{this._meta?.found&&this._fetchSeries(!0)},Ni);let t=this._timerId;typeof t?.unref=="function"&&t.unref()}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},(this._config.default_metric==="vpd"||this._config.default_metric==="temp"||this._config.default_metric==="rh")&&(this._metric=this._config.default_metric,this._metricChosenByUser=!1),(this._config.default_range==="6h"||this._config.default_range==="24h"||this._config.default_range==="7d")&&(this._range=this._config.default_range),this._lastMetaKey="",this._lastSeriesKey="",this._retryAfterMs=0,this._hoverIdx=null,this._hass&&this._maybeRefreshMeta()}set hass(t){if(this._hass=t,!t)return;let e=this._computeLiveKey();e!==this._lastLiveKey&&(this._lastLiveKey=e,this._liveTick+=1),this._maybeRefreshMeta()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_lbl(t,e){return this._meta?.labels?.[t]??e}_computeMetaKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",s=this._hass?.states,o=this._meta?.entities?.phase||"",n=this._meta?.entities?.status||r,l=o&&s?s[o]?.state??"":"",c=n&&s?String(s[n]?.attributes?.is_lights_on??""):"";return`${t}|${e}|${r}|${l}|${c}`}_computeLiveKey(){let t=this._hass?.states,e=this._meta?.entities;if(!t||!e)return"";let r=e.vpd?t[e.vpd]?.state??"":"",s=e.temp?t[e.temp]?.state??"":"",o=e.rh?t[e.rh]?.state??"":"";return`${r}|${s}|${o}`}_availableMetrics(){let t=this._meta?.entities,e=[];return t?.vpd&&e.push("vpd"),t?.temp&&e.push("temp"),t?.rh&&e.push("rh"),e}_liveValueFor(t){let e=this._meta?.entities?.[t];if(e&&this._hass?.states?.[e]){let s=jt(this._hass.states[e]?.state);if(s!==null)return s}let r=this._meta?.live;return r?t==="vpd"?r.vpd_kpa??null:t==="temp"?r.temp_c??null:r.rh_pct??null:null}async _maybeRefreshMeta(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeMetaKey();if(t===this._lastMetaKey&&(this._meta!==null||this._loadingMeta||Date.now()<this._retryAfterMs))return;this._lastMetaKey=t;let e=++this._metaSeq;this._loadingMeta=!0,this._error=null;try{let r={type:"kraut_control/climate_targets",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let s=await this._hass.callWS(r);if(e!==this._metaSeq)return;if(this._meta=s,this._retryAfterMs=0,this._lastMetaKey=this._computeMetaKey(),this._lastLiveKey=this._computeLiveKey(),s.found){let o=this._availableMetrics();o.length>0&&!o.includes(this._metric)?this._metric=o[0]:!this._metricChosenByUser&&!this._config.default_metric&&this._metric==="vpd"&&!s.targets?.vpd_kpa&&o.includes("temp")&&(this._metric="temp"),await this._fetchSeries(!1)}}catch(r){if(e!==this._metaSeq)return;this._error=B(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._metaSeq&&(this._loadingMeta=!1)}}async _fetchSeries(t){if(!this._hass||typeof this._hass.callWS!="function"||!this._meta?.found)return;let e=this._meta.entities?.[this._metric];if(!e){this._series=[];return}let r=`${e}|${this._range}`;if(!t&&r===this._lastSeriesKey&&this._series.length>0)return;this._lastSeriesKey=r;let s=++this._seriesSeq;this._loadingSeries=!0,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null;let o=this._meta.server_now_utc?Vt(this._meta.server_now_utc)??Date.now():Date.now(),n=Math.max(o,Date.now()),l=n-zi[this._range]*36e5;this._windowStartMs=l,this._windowEndMs=n;try{let c;if(this._range==="7d"){let h=await this._hass.callWS({type:"recorder/statistics_during_period",start_time:new Date(l).toISOString(),end_time:new Date(n).toISOString(),statistic_ids:[e],period:"hour",types:["mean","min","max","state"]});if(s!==this._seriesSeq)return;c=Oi(h,e)}else{let h=await this._hass.callWS({type:"history/history_during_period",start_time:new Date(l).toISOString(),end_time:new Date(n).toISOString(),entity_ids:[e],minimal_response:!0,no_attributes:!0,significant_changes_only:!1});if(s!==this._seriesSeq)return;c=Ki(Hi(h,e),_r)}this._series=c}catch(c){if(s!==this._seriesSeq)return;this._series=[],Yi(c)?this._recorderUnavailable=!0:this._error=B(c)}finally{s===this._seriesSeq&&(this._loadingSeries=!1)}}_selectMetric(t){this._metric!==t&&(this._metric=t,this._metricChosenByUser=!0,this._hoverIdx=null,this._fetchSeries(!1))}_selectRange(t){this._range!==t&&(this._range=t,this._hoverIdx=null,this._fetchSeries(!1))}_effectiveSeries(){let t=[...this._series],e=this._liveValueFor(this._metric);if(e!==null&&t.length>0){let r=t[t.length-1],s=Math.max(this._windowEndMs,r.t);s-r.t>15e3&&t.push({t:s,v:e})}return t}_handlePointer(t,e){if(e.length===0)return;let r=t.currentTarget;if(!r)return;let s=r.getBoundingClientRect();if(s.width<=0)return;let o=Math.max(0,Math.min(1,(t.clientX-s.left)/s.width)),n=this._windowStartMs+o*(this._windowEndMs-this._windowStartMs);this._hoverIdx=Vi(e,n)}_handlePlotKeydown(t,e){if(e.length!==0){if(t.key==="Escape"){this._hoverIdx=null;return}t.key==="ArrowLeft"?(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?e.length-1:Math.max(0,this._hoverIdx-1)):t.key==="ArrowRight"&&(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?0:Math.min(e.length-1,this._hoverIdx+1))}}_renderTargetSummary(t){let e=this._meta?.targets;if(!e)return"";let r=this._lbl("target_prefix","Target");if(this._metric==="vpd")return e.vpd_kpa?`${r}: ${qt(e.vpd_kpa,"vpd",t)}`:"";if(this._metric==="rh")return`${r}: ${qt(e.rh_pct,"rh",t)}`;let s=this._lbl("day_short","Day"),o=this._lbl("night_short","Night"),n=qt(e.day_temp_c,"temp",t),l=qt(e.night_temp_c,"temp",t);return n===l?`${r}: ${n}`:`${s} ${n} \xB7 ${o} ${l}`}_renderChart(t){let e=this._meta,r=this._effectiveSeries(),s=fr[this._metric];if(this._recorderUnavailable)return p`
        <div class="cc-empty-box" data-state="recorder-unavailable">
          <ha-icon icon="mdi:database-off-outline"></ha-icon>
          <span>
            ${this._lbl("recorder_unavailable","History unavailable \u2014 enable the Home Assistant Recorder integration to display climate charts.")}
          </span>
        </div>
      `;if(this._loadingSeries&&r.length===0)return p`
        <div class="cc-empty-box" data-state="loading">
          <ha-icon icon="mdi:chart-line"></ha-icon>
          <span>${this._lbl("loading","Loading climate history\u2026")}</span>
        </div>
      `;if(r.length===0)return p`
        <div class="cc-empty-box" data-state="empty">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          <span>
            ${this._lbl("no_history","No history data yet \u2014 waiting for Recorder samples.")}
          </span>
        </div>
      `;let o=this._windowStartMs,n=Math.max(this._windowEndMs,r[r.length-1].t),l=Math.max(1,n-o),c=qi(this._metric,r,e.targets),h=Math.max(1e-4,c.max-c.min),d=w=>Math.max(0,Math.min(ft,(w-o)/l*ft)),u=w=>Math.max(0,Math.min(pt,pt-(w-c.min)/h*pt)),g=Ui(o,n,e),f=Bi(o,n,g),b=[],v=e.targets;if(v)if(this._metric==="temp")for(let w of f){let P=w.isDark?v.night_temp_c:v.day_temp_c,z=d(w.startMs),tt=d(w.endMs),R=u(P[1]),Z=u(P[0]);tt>z&&Z>R&&b.push({x:z,w:tt-z,yTop:R,h:Z-R,isNight:w.isDark})}else{let w=this._metric==="vpd"?v.vpd_kpa:v.rh_pct;if(w){let P=u(w[1]),z=u(w[0]);z>P&&b.push({x:0,w:ft,yTop:P,h:z-P,isNight:!1})}}let L=r.map((w,P)=>`${P===0?"M":"L"}${d(w.t).toFixed(1)},${u(w.v).toFixed(1)}`).join(" "),I=d(r[0].t).toFixed(1),T=r[r.length-1],x=d(T.t),k=u(T.v),A=x.toFixed(1),S=`${L} L${A},${pt} L${I},${pt} Z`,F=this._range==="7d"&&r.some(w=>w.min!==void 0&&w.max!==void 0),C="";if(F){let w=r.map((z,tt)=>`${tt===0?"M":"L"}${d(z.t).toFixed(1)},${u(z.max??z.v).toFixed(1)}`),P=[...r].reverse().map(z=>`L${d(z.t).toFixed(1)},${u(z.min??z.v).toFixed(1)}`);C=`${w.join(" ")} ${P.join(" ")} Z`}let O=this._metric==="rh"&&v?v.hard_max_rh_pct:null,G=O!==null&&O>=c.min&&O<=c.max?u(O):null,j=this._hoverIdx!==null&&this._hoverIdx>=0&&this._hoverIdx<r.length?r[this._hoverIdx]:null,W=j?d(j.t):0,et=j?u(j.v):0,y=j?Gi(j.t,g):!1,V=v?this._metric==="vpd"?v.vpd_kpa:this._metric==="rh"?v.rh_pct:y?v.night_temp_c:v.day_temp_c:null,X=W>ft*.55,Y=[],$=5;for(let w=0;w<$;w++){let P=o+l*w/($-1);Y.push(Qi(P,this._range,t))}let E=this._metric==="vpd"?1:0,D=`cc-area-${this._metric}`,N=this._metric==="temp"&&v&&(v.day_temp_c[0]!==v.night_temp_c[0]||v.day_temp_c[1]!==v.night_temp_c[1]);return p`
      <div class="cc-chart-shell" style="--cc-accent:${s}">
        <div class="cc-y-axis" aria-hidden="true">
          ${c.ticks.map(w=>{let P=(c.max-w)/h*100;return p`
              <span class="cc-y-tick" style="top:${P.toFixed(1)}%">
                ${ht(w,t,E)}
              </span>
            `})}
        </div>

        <div
          class="cc-plot-wrap"
          tabindex="0"
          role="img"
          aria-label="${this._lbl(`tab_${this._metric}`,this._metric)} (${this._range})"
          @pointermove=${w=>this._handlePointer(w,r)}
          @pointerdown=${w=>this._handlePointer(w,r)}
          @pointerleave=${()=>{this._hoverIdx=null}}
          @pointercancel=${()=>{this._hoverIdx=null}}
          @keydown=${w=>this._handlePlotKeydown(w,r)}
        >
          <svg
            class="cc-plot-svg"
            viewBox="0 0 ${ft} ${pt}"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id=${D} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color=${s} stop-opacity="0.24" />
                <stop offset="100%" stop-color=${s} stop-opacity="0.01" />
              </linearGradient>
            </defs>

            ${g.map(w=>{let P=d(w.startMs),z=d(w.endMs);return Q`
                <rect
                  class="cc-dark-band"
                  x=${P.toFixed(1)}
                  y="0"
                  width=${Math.max(0,z-P).toFixed(1)}
                  height=${pt}
                  fill="rgba(99, 102, 241, 0.11)"
                />
              `})}

            ${c.ticks.map(w=>{let P=u(w);return Q`
                <line
                  x1="0"
                  y1=${P.toFixed(1)}
                  x2=${ft}
                  y2=${P.toFixed(1)}
                  stroke="rgba(127, 127, 127, 0.22)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `})}

            ${b.map(w=>Q`
                <rect
                  class="cc-target-band ${w.isNight?"is-night":"is-day"}"
                  x=${w.x.toFixed(1)}
                  y=${w.yTop.toFixed(1)}
                  width=${w.w.toFixed(1)}
                  height=${w.h.toFixed(1)}
                  fill="rgba(34, 197, 94, 0.17)"
                />
                <line
                  x1=${w.x.toFixed(1)}
                  y1=${w.yTop.toFixed(1)}
                  x2=${(w.x+w.w).toFixed(1)}
                  y2=${w.yTop.toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
                <line
                  x1=${w.x.toFixed(1)}
                  y1=${(w.yTop+w.h).toFixed(1)}
                  x2=${(w.x+w.w).toFixed(1)}
                  y2=${(w.yTop+w.h).toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `)}

            ${G!==null?Q`
                  <line
                    class="cc-hard-max-line"
                    x1="0"
                    y1=${G.toFixed(1)}
                    x2=${ft}
                    y2=${G.toFixed(1)}
                    stroke="rgba(239, 68, 68, 0.85)"
                    stroke-width="1.5"
                    stroke-dasharray="5 4"
                    vector-effect="non-scaling-stroke"
                  />
                `:m}

            ${C?Q`
                  <path
                    class="cc-minmax-area"
                    d=${C}
                    fill=${s}
                    fill-opacity="0.18"
                  />
                `:m}

            <path class="cc-area" d=${S} fill="url(#${D})" />
            <path
              class="cc-line"
              d=${L}
              fill="none"
              stroke=${s}
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />

            ${j?Q`
                  <line
                    class="cc-crosshair"
                    x1=${W.toFixed(1)}
                    y1="0"
                    x2=${W.toFixed(1)}
                    y2=${pt}
                    stroke="var(--primary-text-color)"
                    stroke-opacity="0.45"
                    stroke-width="1"
                    stroke-dasharray="3 3"
                    vector-effect="non-scaling-stroke"
                  />
                `:m}
          </svg>

          ${j?p`
                <span
                  class="cc-dot-marker is-hover"
                  style="left:${(W/ft*100).toFixed(2)}%;top:${(et/pt*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
                <div
                  class="cc-tooltip"
                  style=${X?"left: 8px;":"right: 8px;"}
                >
                  <div class="cc-tt-time">
                    <span>${Ji(j.t,this._range,t)}</span>
                    <span>
                      ${y?`\u263E ${this._lbl("tooltip_night","Night")}`:`\u2600 ${this._lbl("tooltip_day","Day")}`}
                    </span>
                  </div>
                  <div class="cc-tt-val">
                    ${re(j.v,this._metric,t)}
                  </div>
                  ${j.min!==void 0&&j.max!==void 0?p`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_min_max","Range")}:
                          ${re(j.min,this._metric,t)} –
                          ${re(j.max,this._metric,t)}
                        </div>
                      `:m}
                  ${V?p`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_target","Target")}:
                          ${qt(V,this._metric,t)}
                        </div>
                      `:m}
                </div>
              `:p`
                <span
                  class="cc-dot-marker is-live"
                  style="left:${(x/ft*100).toFixed(2)}%;top:${(k/pt*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
              `}
        </div>

        <div class="cc-x-axis" aria-hidden="true">
          ${Y.map(w=>p`<span>${w}</span>`)}
        </div>
      </div>

      <div class="cc-legend" style="--cc-accent:${s}">
        ${b.length>0?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${N?this._lbl("legend_day_night_band","Current target band (day / night)"):this._lbl("legend_target_band","Current target band")}
                </span>
              </span>
            `:m}
        ${g.length>0?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${this._lbl("legend_dark_period","Dark period")}</span>
              </span>
            `:m}
        ${G!==null?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${v?.akf_cap_active?this._lbl("legend_akf_max_rh","Mold / AKF ceiling"):this._lbl("legend_hard_max_rh","Mold ceiling")}
                </span>
              </span>
            `:m}
        ${F?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-minmax"></span>
                <span>${this._lbl("legend_min_max","Min\u2013Max range")}</span>
              </span>
            `:m}
      </div>
    `}render(){this._liveTick;let t=this._config.show_header!==!1,e=this._meta?.language||this._resolvedLang();if(!this._meta)return this._error?p`
          <ha-card>
            <div class="cc-error">${this._error}</div>
          </ha-card>
        `:p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:chart-line"></ha-icon>
            <span>${this._lbl("loading","Loading climate history\u2026")}</span>
          </div>
        </ha-card>
      `;if(!this._meta.found)return p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:information-outline"></ha-icon>
            <span>${this._meta.empty_message||"No growbox found."}</span>
          </div>
        </ha-card>
      `;let r=this._availableMetrics();if(r.length===0)return p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:thermometer-off"></ha-icon>
            <span>
              ${this._lbl("no_sensors","No canopy climate sensors configured.")}
            </span>
          </div>
        </ha-card>
      `;let s=this._meta.photoperiod?.is_lights_on??!0,o=this._renderTargetSummary(e);return p`
      <ha-card>
        ${t?p`
              <div class="cc-head">
                <span class="cc-title">
                  <ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon>
                  <span>${this._lbl("heading","Climate history")}</span>
                </span>
              </div>
            `:m}

        <div class="cc-tabs" role="tablist">
          ${r.map(n=>{let l=this._liveValueFor(n),c=Zi(l,n,this._meta?.targets,s),h=this._metric===n,d=this._lbl(`tab_${n}`,n==="vpd"?"Leaf VPD":n==="temp"?"Temp":"RH");return p`
              <button
                type="button"
                role="tab"
                class="cc-tab ${h?"is-active":""}"
                style="--cc-accent:${fr[n]}"
                aria-selected=${h?"true":"false"}
                data-metric=${n}
                @click=${()=>this._selectMetric(n)}
              >
                <span class="cc-tab-top">
                  <span
                    class="cc-status-dot is-${c}"
                    title=${this._lbl(`status_${c}`,"")}
                  ></span>
                  <span>${d}</span>
                </span>
                <span class="cc-tab-val">
                  ${re(l,n,e)}
                </span>
              </button>
            `})}
        </div>

        <div class="cc-toolbar">
          <span class="cc-target-summary">${o}</span>
          <div class="cc-ranges" role="group">
            ${["6h","24h","7d"].map(n=>{let l=this._range===n;return p`
                <button
                  type="button"
                  class="cc-range-btn ${l?"is-active":""}"
                  aria-pressed=${l?"true":"false"}
                  data-range=${n}
                  @click=${()=>this._selectRange(n)}
                >
                  ${this._lbl(`range_${n}`,n)}
                </button>
              `})}
          </div>
        </div>

        ${this._renderChart(e)}
        ${this._error?p`<div class="cc-error">${this._error}</div>`:m}
      </ha-card>
    `}};q("kraut-control-climate-chart-card",Ae);rt({type:"kraut-control-climate-chart-card",name:"KrautControl Climate History",description:"Interactive Leaf VPD, Temperature, and Humidity trend chart with green target bands and dark-period shading.",preview:!1,documentationURL:"https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md"});var br=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],vr=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],xr={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function Xi(a,i,t=1600){if(!Number.isFinite(a)||!Number.isFinite(i)||a<=0||i<=0)return{width:0,height:0};let e=Math.max(1,Math.round(t)),r=Math.max(a,i);if(r<=e)return{width:Math.round(a),height:Math.round(i)};let s=e/r;return{width:Math.max(1,Math.round(a*s)),height:Math.max(1,Math.round(i*s))}}function ta(a){let i=[];for(let e=0;e<a.length;e+=32768)i.push(String.fromCharCode(...a.subarray(e,e+32768)));return btoa(i.join(""))}async function ea(a){if(typeof FileReader<"u")return await new Promise((e,r)=>{let s=new FileReader;s.onload=()=>{typeof s.result=="string"?e(s.result):r(new Error("Could not read image file."))},s.onerror=()=>r(new Error("Could not read image file.")),s.readAsDataURL(a)});let i=await a.arrayBuffer();return`data:${a.type||"image/jpeg"};base64,${ta(new Uint8Array(i))}`}function yr(a){let i=/^data:([^;]*);base64,(.*)$/i.exec(a);return i?{mimeType:(i[1]||"image/jpeg").toLowerCase(),base64:i[2]}:{mimeType:"image/jpeg",base64:""}}function ra(a){return new Promise((i,t)=>{let e=new Image;e.onload=()=>i(e),e.onerror=()=>t(new Error("Failed to decode image.")),e.src=a})}async function wr(a,i=1600,t=.84){if(!a||a.size<=0)throw new Error("Image file is empty.");if(a.type&&!a.type.toLowerCase().startsWith("image/"))throw new Error(`Unsupported file type (${a.type}).`);let e=await ea(a),r=yr(e);if(!r.base64)throw new Error("Image file could not be encoded.");if(typeof document<"u"&&typeof Image<"u")try{let s=await ra(e),o=s.naturalWidth||s.width,n=s.naturalHeight||s.height,l=Xi(o,n,i);if(l.width>0&&l.height>0){let c=document.createElement("canvas");c.width=l.width,c.height=l.height;let h=c.getContext?.("2d");if(h){h.drawImage(s,0,0,l.width,l.height);let d=c.toDataURL("image/jpeg",t),u=yr(d);if(u.base64&&u.mimeType==="image/jpeg")return{base64:u.base64,previewUrl:d,mimeType:"image/jpeg"}}}}catch{}if(a.size>2097152)throw new Error("Image exceeds the 2 MB upload limit.");return{base64:r.base64,previewUrl:e,mimeType:r.mimeType}}function ie(a){return .61094*Math.exp(17.625*a/(a+243.04))}function _(a,i=".",t=null){let e=Number(a);if(!Number.isFinite(e))return String(a??"");let r;if(t!==null)r=e.toFixed(t);else{let s=Math.round(e*10)/10;r=Number.isInteger(s)?String(s):s.toFixed(1)}return i&&i!=="."?r.replace(".",i):r}function Re(a,i){return ie(a)*(i/100)*2166.74/(a+273.15)}function ia(a,i,t){let r=Re(a,i)*(t+273.15)/2166.74,s=ie(t);return Math.min(100,Math.max(1,r/s*100))}function aa(a,i,t){if(a<=0||a<=i)return{tapL:t,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let e=Math.min(1,Math.max(0,i/a)),r=t*e,s=Math.max(0,t-r),o=Math.round(e*100);return{tapL:r,roL:s,tapPct:o,roPct:100-o,noRoNeeded:!1}}function Dt(a,i,t){let e=Math.min(100,Math.max(.1,i)),r=a+t,s=ie(a)*(e/100),o=Math.max(0,ie(r)-s),n=Math.log(e/100)+17.625*a/(243.04+a),l=243.04*n/(17.625-n),c=r-l;return{leafTempC:r,leafVpd:o,dewPointC:l,spreadC:c}}function J(a,i,t){return!Array.isArray(i)||i.length<2||!Number.isFinite(a)?"badge-soft":a>=i[0]&&a<=i[1]?"badge-ok":a>=i[0]-t&&a<=i[1]+t?"badge-warn":"badge-danger"}function $r(a,i,t,e,r,s,o){if(!o||!Array.isArray(i)||i.length<2||!Number.isFinite(a))return null;let n=`${_(i[0],s,e)}\u2013${_(i[1],s,e)} ${t}`.trim();return a<i[0]?{text:r.calc_tent_low.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:a>i[1]?{text:r.calc_tent_high.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:{text:r.calc_tent_in.replace("{tent}",o).replace("{band}",n),cls:"badge-ok"}}function sa(a,i){return a<12?{cls:"badge-info",text:i.dli_bands.low}:a<=18?{cls:"badge-info",text:i.dli_bands.seedling}:a<=40?{cls:"badge-ok",text:i.dli_bands.veg}:a<=50?{cls:"badge-ok",text:i.dli_bands.flower}:{cls:"badge-warn",text:i.dli_bands.high}}function oa(a,i){return a<.4?{cls:"badge-danger",text:i.vpd_bands.low}:a<=.8?{cls:"badge-info",text:i.vpd_bands.seedling}:a<=1.2?{cls:"badge-ok",text:i.vpd_bands.veg}:a<=1.6?{cls:"badge-ok",text:i.vpd_bands.flower}:{cls:"badge-warn",text:i.vpd_bands.high}}function na(a,i){return a>=3?{cls:"badge-ok",text:i.mold_safe}:a>=2?{cls:"badge-warn",text:i.mold_watch}:{cls:"badge-danger",text:i.mold_risk}}function la(a,i){return a>=75?{text:i.calc_night_risk,cls:"badge-danger"}:a>=62?{text:i.calc_night_watch,cls:"badge-warn"}:{text:i.calc_night_safe,cls:"badge-ok"}}function ca(a,i){return a>=1?{text:i.calc_intake_dry,cls:"badge-ok"}:a>.2?{text:i.calc_intake_marginal,cls:"badge-warn"}:{text:i.calc_intake_wet,cls:"badge-danger"}}function kr(a,i,t){let e=i.ui,r=i.decimal_sep||".",s=i.number_locale||"en-US",o=a.dliMode==="dli_to_ppfd",n=o?a.targetDli:a.ppfd*a.hours*3600/1e6,l=o?Math.round(a.targetDli*1e6/(a.hours*3600)):a.ppfd,c=Math.round(l/.0185),h=Dt(a.airTemp,a.rh,a.leafOffset),d=ia(a.airTemp,a.rh,a.nightTemp),u=Re(a.airTemp,a.rh),g=Re(a.roomTemp,a.roomRh),f=u-g,b=aa(a.tapEc,a.baseEc,a.mixLiters),v=b.noRoNeeded?e.calc_ro_none:e.calc_ro_ratio.replace("{tap}",String(b.tapPct)).replace("{ro}",String(b.roPct)).replace("{ec}",_(a.baseEc,r,2));return{sep:r,numLocale:s,isRev:o,dli:n,effPpfd:l,luxEst:c,luxStr:c.toLocaleString(s),dliState:sa(n,e),dliTentBadge:$r(n,t?.targets?.dli,"mol/m\xB2/d",0,e,r,t?.name),metrics:h,vpdState:oa(h.leafVpd,e),moldState:na(h.spreadC,e),vpdTentBadge:$r(h.leafVpd,t?.targets?.vpd_kpa,"kPa",2,e,r,t?.name),nightRh:d,tentAh:u,roomAh:g,deltaAh:f,nightState:la(d,e),intakeState:ca(f,e),ppm500:Math.round(a.ecVal*500),ppm640:Math.round(a.ecVal*640),ppm700:Math.round(a.ecVal*700),mix:b,mixNote:v}}function M(a){return String(a??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function nt(a,i){if(!i||!a?.states)return null;let t=a.states[i];if(!t||t.state==="unavailable"||t.state==="unknown")return null;let e=Number(t.state);return Number.isFinite(e)?e:null}function Sr(a,i){if(!i||!a?.states)return null;let t=a.states[i];return!t||t.state==="unavailable"||t.state==="unknown"?null:t.state==="on"}function Cr(a,i){if(!a)return null;let t=a.entities||{},e=a.snapshot||{},r=nt(i,t.temp)??(Number.isFinite(e.air_temp_c)?Number(e.air_temp_c):null),s=nt(i,t.rh)??(Number.isFinite(e.rh_pct)?Number(e.rh_pct):null),o=nt(i,t.vpd),n=nt(i,t.dp_spread),l=Sr(i,t.condensation_risk),c=nt(i,t.dli),h=nt(i,t.ppfd)??(Number.isFinite(e.ppfd)?Number(e.ppfd):null),d=Sr(i,t.drying_eq),u=nt(i,t.room_temp)??(Number.isFinite(e.room_temp_c)?Number(e.room_temp_c):null),g=nt(i,t.room_rh)??(Number.isFinite(e.room_rh_pct)?Number(e.room_rh_pct):null),b=(t.status&&i?.states?i.states[t.status]:void 0)?.attributes?.is_lights_on,v=typeof b=="boolean"?b:typeof a.is_lights_on=="boolean"?a.is_lights_on:!0,L=v?Number.isFinite(a.day_leaf_offset_c)?Number(a.day_leaf_offset_c):-1.5:Number.isFinite(a.night_leaf_offset_c)?Number(a.night_leaf_offset_c):0,I=Number.isFinite(e.leaf_offset_c)?Number(e.leaf_offset_c):L,T=n!==null?n:r!==null&&s!==null&&s>0?Dt(r,s,I).spreadC:null,x=(Array.isArray(t.zones)?t.zones:[]).map(A=>({name:A.name,substrate:A.substrate,vwc:nt(i,A.vwc),ec:nt(i,A.ec),ph:nt(i,A.ph),waterTemp:nt(i,A.water_temp)})),k=(Array.isArray(t.jars)?t.jars:[]).map(A=>({name:A.name,rh:nt(i,A.rh),burpThreshold:A.burp_threshold??64}));return{temp:r,rh:s,vpd:o,dpSpread:T,condRisk:l,dli:c,ppfd:h,dryingEq:d,roomTemp:u,roomRh:g,isLightsOn:v,leafOffset:I,hoursOn:a.targets?.hours_on??e.hours_on??null,zones:x,jars:k,tentName:a.name}}function da(a){return p`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${a.label}</span>
        <span class="badge ${a.cls}">${a.valStr}</span>
      </div>
      ${a.targetStr?p`<div class="hint">${a.targetStr}</div>`:m}
    </div>
  `}function Mr(a,i){return!Array.isArray(i)||i.length<2||!Number.isFinite(a)?"badge-soft":a>i[1]+5?"badge-danger":a>i[1]?"badge-warn":a>=i[0]?"badge-ok":"badge-soft"}function Lr(a,i,t,e){if(!a||!i)return m;let r=a.targets||{},s=[];if(i.dpSpread!==null){let o=r.dp_spread_c??2.5,n=i.dpSpread>=o?"badge-ok":i.dpSpread>=o-.8?"badge-warn":"badge-danger";s.push({label:t.calc_dp_spread,valStr:`${_(i.dpSpread,e,1)} \xB0C`,cls:n,title:`${t.live_target_prefix}: \u2265 ${_(o,e,1)} \xB0C`})}for(let o of i.zones){if(o.vwc!==null&&s.push({label:`${o.name} \xB7 VWC`,valStr:`${_(o.vwc,e,1)}%`,cls:"badge-soft",title:""}),o.ph!==null){let n=o.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];s.push({label:`${o.name} \xB7 pH`,valStr:_(o.ph,e,2),cls:J(o.ph,n,.3),title:`${t.live_target_prefix}: ${_(n[0],e,1)}\u2013${_(n[1],e,1)}`})}o.ec!==null&&s.push({label:`${o.name} \xB7 EC`,valStr:`${_(o.ec,e,2)} mS/cm`,cls:"badge-soft",title:""}),o.waterTemp!==null&&s.push({label:`${o.name} \xB7 H\u2082O`,valStr:`${_(o.waterTemp,e,1)} \xB0C`,cls:J(o.waterTemp,[18,22],2),title:`${t.live_target_prefix}: 18\u201322 \xB0C`})}a.phase==="drying"&&i.dryingEq!==null&&s.push({label:"60/60",valStr:i.dryingEq?t.live_eq_ready:t.live_eq_pending,cls:i.dryingEq?"badge-ok":"badge-soft",title:""});for(let o of i.jars)if(o.rh!==null){let n=o.rh>=o.burpThreshold?"badge-danger":J(o.rh,[58,62],2),l=o.rh>=o.burpThreshold?t.live_burp_due:t.live_jar_ok;s.push({label:o.name,valStr:`${_(o.rh,e,1)}%`,cls:n,title:l})}return s.length?p`
    <div class="targets-extra-live" data-live-slot="targets-extra">
      <span class="targets-extra-tent">${a.name}:</span>
      ${s.map(o=>p`
          <span class="targets-extra-item" title=${o.title}>
            <span class="targets-extra-label">${o.label}</span>
            <span class="badge ${o.cls}">${o.valStr}</span>
          </span>
        `)}
    </div>
  `:m}function Tr(a,i,t,e,r){if(!a||!i)return m;let s=xr[t]||"light_heat",o=a.targets||{},n=i.isLightsOn===!1&&o.night_temp_c?o.night_temp_c:o.day_temp_c,l=[];if(s==="light_heat")i.temp!==null&&l.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(i.temp,r,1)} \xB0C`,targetStr:"",cls:J(i.temp,n,1.5)}),i.vpd!==null&&l.push({label:e.col_vpd,valStr:`${_(i.vpd,r,2)} kPa`,targetStr:"",cls:J(i.vpd,o.vpd_kpa,.2)}),i.ppfd!==null?l.push({label:e.col_ppfd,valStr:`${Math.round(i.ppfd)} \xB5mol`,targetStr:"",cls:J(i.ppfd,o.ppfd,100)}):i.dli!==null&&l.push({label:e.col_dli,valStr:`${_(i.dli,r,1)} mol/m\xB2/d`,targetStr:"",cls:J(i.dli,o.dli,5)});else if(s==="nutrients_vpd"){i.vpd!==null&&l.push({label:e.col_vpd,valStr:`${_(i.vpd,r,2)} kPa`,targetStr:"",cls:J(i.vpd,o.vpd_kpa,.2)});for(let c of i.zones){if(c.ph!==null){let h=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];l.push({label:`${c.name} \xB7 pH`,valStr:_(c.ph,r,2),targetStr:"",cls:J(c.ph,h,.3)})}c.ec!==null&&l.push({label:`${c.name} \xB7 EC`,valStr:`${_(c.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(s==="mold"){if(i.rh!==null){let c=Number.isFinite(o.max_rh_pct)&&i.rh>Number(o.max_rh_pct)?"badge-danger":J(i.rh,o.rh_pct,5);l.push({label:e.col_rh,valStr:`${_(i.rh,r,0)}%`,targetStr:"",cls:c})}if(i.dpSpread!==null){let c=o.dp_spread_c??2.5;l.push({label:e.calc_dp_spread,valStr:`${_(i.dpSpread,r,1)} \xB0C`,targetStr:"",cls:i.dpSpread>=c?"badge-ok":"badge-danger"})}i.condRisk!==null&&l.push({label:"Dew / Mold",valStr:i.condRisk?e.condensation_on:e.condensation_off,targetStr:"",cls:i.condRisk?"badge-danger":"badge-ok"})}else if(s==="roots"){for(let c of i.zones)c.vwc!==null&&l.push({label:`${c.name} \xB7 VWC`,valStr:`${_(c.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&l.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${_(c.waterTemp,r,1)} \xB0C`,targetStr:"",cls:J(c.waterTemp,[18,22],2)});!l.length&&i.temp!==null&&l.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(i.temp,r,1)} \xB0C`,targetStr:"",cls:J(i.temp,n,1.5)})}else s==="pests"&&(i.temp!==null&&l.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${_(i.temp,r,1)} \xB0C`,targetStr:"",cls:J(i.temp,n,1.5)}),i.rh!==null&&l.push({label:e.col_rh,valStr:`${_(i.rh,r,0)}%`,targetStr:"",cls:J(i.rh,o.rh_pct,5)}));return l.length?p`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${e.live_diag_title.replace("{tent}",a.name)}
      </div>
      <div class="live-grid">${l.map(da)}</div>
    </div>
  `:m}var Ar=K`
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
    font-size: var(--kc-font-s, 0.8125rem);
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
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .tab-btn:hover:not(.active) {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
  }
  .tab-btn.active {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .step-label {
    font-size: var(--kc-font-m, 0.875rem);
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
    font-size: var(--kc-font-m, 0.875rem);
    cursor: pointer;
    text-align: left;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .mini-btn {
    padding: 6px 12px;
    min-height: 34px;
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .pill:hover:not(.active),
  .mini-btn:hover:not(.active) {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
  }
  .pill.active,
  .mini-btn.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    font-weight: 600;
  }
  .result-box,
  .panel-card {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    border-radius: 12px;
    padding: 16px;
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
    font-size: var(--kc-font-s, 0.8125rem);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .result-title,
  .panel-title {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
  }
  .panel-title {
    margin-bottom: 10px;
  }
  .result-subhead {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    margin: 10px 0 4px;
  }
  .result-text {
    margin: 4px 0;
    font-size: var(--kc-font-body, 0.9375rem);
    line-height: 1.5;
  }
  .clean-list {
    margin: 4px 0 8px;
    padding-left: 18px;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
  }
  .clean-list li {
    margin-bottom: 4px;
  }
  .result-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .diag-footer-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .diag-ask-ai-btn {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .diag-ask-ai-btn:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .hint {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    line-height: 1.45;
  }
  .link-btn {
    display: inline-block;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .link-btn:hover {
    text-decoration: underline;
  }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: var(--kc-font-s, 0.8125rem);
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
  /* Distinct 5-color control-tier progression T0..T4 (W-39) */
  .badge-tier-0 {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
  }
  .badge-tier-1 {
    background: rgba(139, 92, 246, 0.18);
    color: color-mix(in srgb, #8b5cf6 52%, var(--primary-text-color));
    border: 1px solid rgba(139, 92, 246, 0.42);
  }
  .badge-tier-2 {
    background: rgba(245, 158, 11, 0.18);
    color: color-mix(in srgb, #d97706 50%, var(--primary-text-color));
    border: 1px solid rgba(245, 158, 11, 0.45);
  }
  .badge-tier-3 {
    background: rgba(14, 165, 233, 0.18);
    color: color-mix(in srgb, #0284c7 50%, var(--primary-text-color));
    border: 1px solid rgba(14, 165, 233, 0.44);
  }
  .badge-tier-4 {
    background: rgba(34, 197, 94, 0.18);
    color: color-mix(in srgb, #16a34a 48%, var(--primary-text-color));
    border: 1px solid rgba(34, 197, 94, 0.42);
  }
  /* Switchable single calculator layout (W-35) */
  .calc-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .calc-subnav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .calc-split {
    display: grid;
    grid-template-columns: minmax(260px, 1fr) minmax(300px, 1.35fr);
    gap: 20px;
    align-items: start;
  }
  .calc-controls,
  .calc-visual {
    min-width: 0;
  }
  @media (max-width: 760px) {
    .calc-split {
      grid-template-columns: 1fr;
      gap: 14px;
    }
  }
  .mix-ratio-bar {
    display: flex;
    height: 22px;
    border-radius: 8px;
    overflow: hidden;
    margin: 10px 0 4px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .mix-seg-tap {
    background: color-mix(in srgb, #f59e0b 65%, transparent);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-seg-ro {
    background: color-mix(in srgb, #0ea5e9 65%, transparent);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    font-size: var(--kc-font-m, 0.875rem);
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
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
  }
  .metric-value {
    font-size: 1.05rem;
    font-weight: 700;
    margin-top: 2px;
  }
  .metric-value small {
    font-size: var(--kc-font-s, 0.8125rem);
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
  .target-live-row {
    margin-top: 4px;
  }
  .live-inline {
    font-size: var(--kc-font-s, 0.8125rem);
    padding: 2px 7px;
  }
  .targets-extra-live {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .targets-extra-tent {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .targets-extra-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .targets-extra-label {
    color: var(--secondary-text-color);
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }
  th,
  td {
    padding: 8px 10px;
    text-align: left;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: nowrap;
    vertical-align: top;
  }
  th {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    font-weight: 600;
  }
  /* Global table row hover highlighting (W-38) */
  tbody tr {
    transition: background-color 0.12s ease;
  }
  tbody tr:hover {
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  }
  tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  tbody tr.row-active:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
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
    font-size: var(--kc-font-body, 0.9375rem);
  }
  /* Single-column divider lists for Handbook chapters & Glossary (W-42 / W-43 / W-19) */
  .chapter-list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .chapter-row,
  .glossary-row {
    padding: 12px 6px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    transition: background-color 0.12s ease;
  }
  .chapter-row:hover,
  .glossary-row:hover {
    background: color-mix(in srgb, var(--primary-text-color) 4%, transparent);
  }
  .chapter-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 6px;
    font-size: var(--kc-font-l, 1rem);
  }
  .chapter-head-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .chapter-points {
    margin: 4px 0 0;
  }
  .glossary-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }
  .glossary-row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 4px;
  }
  .glossary-row-title {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .glossary-term {
    font-size: var(--kc-font-body, 0.9375rem);
    font-weight: 600;
  }
  .glossary-def {
    margin: 2px 0 0;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
    color: var(--secondary-text-color);
  }
  .glossary-row-link {
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .search-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .search-bar-row .search-input {
    margin-bottom: 0;
    flex: 1;
  }
  .search-count {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .chapter-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 700;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
    flex-shrink: 0;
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
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    margin-bottom: 4px;
  }
  .card-footer {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
    font-size: var(--kc-font-s, 0.8125rem);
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
  .live-diag-box {
    margin: 6px 0 8px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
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
    font-size: var(--kc-font-s, 0.8125rem);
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
    width: 142px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
  }
  .symptom-svg-caption {
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: 1.3;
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
    padding: 6px 12px;
    font-size: var(--kc-font-s, 0.8125rem);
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
    padding: 6px 11px;
    min-height: 34px;
    font-size: var(--kc-font-s, 0.8125rem);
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
    min-width: 230px;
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
    font-size: var(--kc-font-s, 0.8125rem);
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
    font-size: var(--kc-font-m, 0.875rem);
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
    margin-top: 12px;
    padding: 14px 16px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.06)));
  }
  .ai-md {
    font-size: var(--kc-font-body, 0.9375rem);
    line-height: 1.55;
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
    font-size: var(--kc-font-l, 1rem);
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .ai-md h4 {
    font-size: var(--kc-font-body, 0.9375rem);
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
    font-size: 0.85em;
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
    font-size: var(--kc-font-m, 0.875rem);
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
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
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
  }
  .setup-rec-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
    padding: 8px 0;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .setup-rec-item:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-bottom: 12px;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--primary-text-color);
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  /* Distinct importance colors + uniform 14x14 inline SVG alignment (W-39 / W-40) */
  .setup-imp-cell {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .setup-imp-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 1.25;
  }
  .imp-icon {
    display: inline-block;
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    vertical-align: middle;
  }
  .imp-core {
    color: var(--primary-color, #03a9f4);
  }
  .imp-high {
    color: var(--warning-color, #d97706);
  }
  .imp-situational {
    color: #0d9488;
  }
  .imp-optional {
    color: var(--secondary-text-color);
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-row-status {
    display: inline-block;
    margin-left: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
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
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .chart-box {
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .chart-box-compact {
    margin: 0;
    padding: 8px 10px;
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
    font-size: var(--kc-font-s, 0.8125rem);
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
`;var Rr={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},se=a=>(...i)=>({_$litDirective$:a,values:i}),ae=class{constructor(i){}get _$AU(){return this._$AM._$AU}_$AT(i,t,e){this._$Ct=i,this._$AM=t,this._$Ci=e}_$AS(i,t){return this.update(i,t)}update(i,t){return this.render(...t)}};var Ct=class extends ae{constructor(i){if(super(i),this.it=m,i.type!==Rr.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(i){if(i===m||i==null)return this._t=void 0,this.it=i;if(i===mt)return i;if(typeof i!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(i===this.it)return this._t;this.it=i;let t=[i];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}};Ct.directiveName="unsafeHTML",Ct.resultType=1;var _t=se(Ct);var pa=/^https?:\/\/[^\s<>"']+$/i;function Mt(a){let i=M(a),t=[],e=o=>{let n=t.length;return t.push(o),`\0TOK${n}\0`},s=i.replace(/`([^`\n]+)`/g,(o,n)=>e(`<code>${n}</code>`)).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(o,n,l)=>{let c=l.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");if(!pa.test(c))return n;let h=M(c),d=n.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/__([^_\n]+)__/g,"<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");return e(`<a href="${h}" target="_blank" rel="noopener noreferrer">${d}</a>`)});s=s.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),s=s.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),s=s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");for(let o=0;o<2;o+=1)s=s.replace(/\u0000TOK(\d+)\u0000/g,(n,l)=>{let c=Number(l);return t[c]??""});return s}function Ee(a){return a.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(t=>t.trim())}function Er(a){let i=Ee(a);return i.length>=2&&i.every(t=>/^:?-{3,}:?$/.test(t))}function Pr(a){let i=String(a||"").replace(/\r\n?/g,`
`).trim();if(!i)return"";let t=i.split(`
`),e=[],r=0;for(;r<t.length;){let s=t[r],o=s.trim();if(!o){r+=1;continue}if(/^```/.test(o)){let c=[];for(r+=1;r<t.length&&!/^```/.test(t[r].trim());)c.push(t[r]),r+=1;r<t.length&&(r+=1),e.push(`<pre class="ai-md-code"><code>${M(c.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(o)){e.push("<hr>"),r+=1;continue}let n=/^(#{1,6})\s+(.+?)\s*#*$/.exec(o);if(n){let h=n[1].length<=2?"h3":"h4";e.push(`<${h}>${Mt(n[2])}</${h}>`),r+=1;continue}if(o.includes("|")&&r+1<t.length&&Er(t[r+1])){let c=Ee(s);r+=2;let h=[];for(;r<t.length&&t[r].trim()!==""&&t[r].includes("|");)h.push(Ee(t[r])),r+=1;let d=`<thead><tr>${c.map(g=>`<th>${Mt(g)}</th>`).join("")}</tr></thead>`,u=h.length?`<tbody>${h.map(g=>`<tr>${c.map((f,b)=>`<td>${Mt(g[b]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";e.push(`<div class="ai-md-table-wrap"><table>${d}${u}</table></div>`);continue}if(/^>\s?/.test(o)){let c=[];for(;r<t.length&&/^>\s?/.test(t[r].trim());)c.push(t[r].trim().replace(/^>\s?/,"")),r+=1;e.push(`<blockquote>${c.map(h=>Mt(h)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(o)){let c=[];for(;r<t.length&&/^[-*•]\s+/.test(t[r].trim());)c.push(`<li>${Mt(t[r].trim().replace(/^[-*•]\s+/,""))}</li>`),r+=1;e.push(`<ul>${c.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(o)){let c=[];for(;r<t.length&&/^\d+[.)]\s+/.test(t[r].trim());)c.push(`<li>${Mt(t[r].trim().replace(/^\d+[.)]\s+/,""))}</li>`),r+=1;e.push(`<ol>${c.join("")}</ol>`);continue}let l=[];for(;r<t.length&&t[r].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(t[r].trim())&&!(t[r].includes("|")&&r+1<t.length&&Er(t[r+1]));)l.push(Mt(t[r].trim())),r+=1;l.length&&e.push(`<p>${l.join("<br>")}</p>`)}return e.join(`
`)}var ha=["live_climate","statistics","hardware"];function ua(a){return Array.isArray(a.ai_sections)&&a.ai_sections.length>0?a.ai_sections:[...ha]}function ga(a,i){if(i.selectedSections===null)return[...a];let t=new Set(i.selectedSections);return a.filter(e=>t.has(e))}function Pe(a,i){let t=i.ai_prompts?.symptom_text;return t?t.replace("{cause}",a.cause).replace("{symptom}",a.label):`${a.cause} (${a.label})`}function ma(a,i,t,e,r){let s=r.ai_prompts;if(!s)return[];let o=[];return s.overall_label&&s.overall_text&&o.push({id:"overall",label:s.overall_label,text:s.overall_text}),s.climate_label&&s.climate_text&&o.push({id:"climate",label:s.climate_label,text:s.climate_text}),(t.includes("camera")||i.photos.length>0)&&s.leaf_photo_label&&s.leaf_photo_text&&o.push({id:"leaf_photo",label:s.leaf_photo_label,text:s.leaf_photo_text}),a.phase==="drying"||a.phase==="curing"?s.drying_label&&s.drying_text&&o.push({id:"drying",label:s.drying_label,text:s.drying_text}):s.phase_label&&s.phase_text&&o.push({id:"phase",label:s.phase_label,text:s.phase_text}),t.includes("energy")&&s.energy_label&&s.energy_text&&o.push({id:"energy",label:s.energy_label,text:s.energy_text}),e&&s.symptom_label&&s.symptom_text&&e.cause&&o.push({id:`symptom_${e.id}`,label:s.symptom_label.replace("{cause}",e.cause),text:Pe(e,r)}),o}function Ir({loc:a,activeCtx:i,aiState:t,activeSymptom:e,callbacks:r}){let s=a.ui;if(!i||!i.ai_task_entity||!i.entities?.status||!t){let g=i?.name||"Growbox",f=(s.ai_setup_hint||"Configure an AI Task entity in KrautControl options to enable the read-only AI Grow Check for {tent}.").replace("{tent}",g);return p`
      <div class="section-block">
        <div class="panel-card ai-panel">
          <div class="ai-panel-head">
            <div class="panel-title" style="margin-bottom: 0;">✨ ${s.ai_title}</div>
            <span class="badge badge-soft">${s.ai_readonly_badge||"Read-Only"}</span>
          </div>
          <p class="result-text">${f}</p>
        </div>
      </div>
    `}let o=ua(i),n=ga(o,t),l=new Set(n),c=ma(i,t,o,e,s),h=n.length===o.length?(s.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(o.length)):(s.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(n.length)).replace("{total}",String(o.length)),d=t.photos.length>=3,u=m;if(t.error)u=p`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${s.ai_error} ${t.error}
      </p>
    `;else if(t.result){let g=t.result.camera_attached?s.ai_cam_yes:t.result.camera_skipped_reason==="dark_period_guard"?s.ai_cam_dark:t.result.camera_skipped_reason==="disabled"&&s.ai_cam_disabled||s.ai_cam_no,f=Number(t.result.user_photos_attached||0),b=Pr(t.result.analysis||"");u=p`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${i.name}</span>
          <span class="badge ${t.result.camera_attached?"badge-ok":"badge-soft"}">
            ${g}
          </span>
          ${f>0?p`
                <span class="badge badge-ok">
                  📷
                  ${(s.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(f))}
                </span>
              `:m}
        </div>
        <div class="ai-md">${_t(b)}</div>
      </div>
    `}return p`
    <div class="section-block">
      <div class="panel-card ai-panel">
        <div class="ai-panel-head">
          <div class="panel-title" style="margin-bottom: 0;">
            ✨ ${s.ai_title} · ${i.name}
          </div>
          <span class="badge badge-soft">${s.ai_readonly_badge||"Read-Only"}</span>
        </div>
        ${c.length>0?p`
              <div class="ai-chips-row">
                ${c.map(g=>p`
                    <button
                      type="button"
                      class="ai-chip ${t.focus.trim()===g.text.trim()?"active":""}"
                      data-ai-chip=${g.id}
                      @click=${()=>r.onSelectAiPrompt(g.text)}
                    >
                      ${g.label}
                    </button>
                  `)}
              </div>
            `:m}
        <form
          class="ai-input-row"
          id="form-ai-check"
          @submit=${g=>{g.preventDefault(),r.onRunAiCheck()}}
        >
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label=${s.ai_focus_placeholder}
            placeholder=${s.ai_focus_placeholder}
            .value=${t.focus}
            @input=${g=>{let f=g.target;f&&r.onAiFocusInput(f.value)}}
          />
          <button
            type="submit"
            class="pill active"
            id="btn-run-ai"
            ?disabled=${t.busy}
          >
            ${t.busy?s.ai_running:s.ai_run_btn}
          </button>
        </form>
        <div class="ai-toolbar-row">
          <details class="ai-sources-dropdown" id="ai-sources-dropdown">
            <summary
              class="ai-tool-btn"
              aria-label=${s.ai_sources_title||"Context data sources"}
            >
              <span>${h}</span>
              <span aria-hidden="true">▾</span>
            </summary>
            <div class="ai-sources-menu">
              <div class="ai-sources-menu-title">
                ${s.ai_sources_title||"Context data sources"}
              </div>
              ${o.map(g=>{let f=s.ai_sources?.[g]||g;return p`
                  <label class="ai-source-option">
                    <input
                      type="checkbox"
                      data-ai-section=${g}
                      .checked=${l.has(g)}
                      @change=${()=>r.onToggleAiSection(g)}
                    />
                    <span>${f}</span>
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
            @change=${g=>{let f=g.target;f?.files&&f.files.length>0&&(r.onAddAiPhotos(f.files),f.value="")}}
          />
          <button
            type="button"
            class="ai-tool-btn"
            id="btn-ai-photo"
            title=${s.ai_photo_btn_title||""}
            ?disabled=${d||t.busy}
            @click=${g=>{g.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
          >
            📷 ${s.ai_photo_btn||"Photo"}${t.photos.length>0?` (${t.photos.length}/${3})`:""}
          </button>
        </div>
        ${t.photos.length>0?p`
              <div class="ai-photo-strip">
                ${t.photos.map(g=>p`
                    <div class="ai-photo-thumb" data-photo-id=${g.id}>
                      <img src=${g.previewUrl} alt=${g.name} />
                      <button
                        type="button"
                        class="ai-photo-remove"
                        ?disabled=${t.busy}
                        aria-label=${s.ai_photo_remove||"Remove photo"}
                        @click=${()=>r.onRemoveAiPhoto(g.id)}
                      >
                        ×
                      </button>
                    </div>
                  `)}
              </div>
            `:m}
        ${u}
      </div>
    </div>
  `}var Fr=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function Ie(a){return Fr[a%Fr.length]}function bt(a,i,t){return Math.min(t,Math.max(i,a))}function fa(a){let i=String(a||"").split("/")[0].split("(")[0].trim();return i.length>13?`${i.slice(0,12)}\u2026`:i}function jr({phases:a,metric:i="vpd",lang:t="en",sep:e=".",activePhase:r=null,activeEntries:s=null,live:o=null,liveEntries:n=null,t:l={}}){let c=Array.isArray(a)?a:[];if(c.length===0)return"";let h=640,d=204,u=44,g=16,f=16,b=40,v=h-u-g,L=d-f-b,I=v/c.length,T={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},x=T[i]||T.vpd,k=$=>u+I*($+.5),A=$=>f+L*(1-(bt($,x.min,x.max)-x.min)/(x.max-x.min)),S=x.ticks.map($=>{let E=A($).toFixed(1);return`
        <line x1="${u}" y1="${E}" x2="${h-g}" y2="${E}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${u-6}" y="${(Number(E)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${M(_($,e,i==="vpd"?1:0))}</text>
      `}).join(""),F=new Set;if(Array.isArray(s)&&s.length>0)for(let $ of s)$?.phase&&F.add($.phase);else r&&F.add(r);let C=c.map(($,E)=>{if(!F.has($.phase))return"";let D=(u+I*E+2).toFixed(1),N=Math.max(4,I-4).toFixed(1);return`<rect x="${D}" y="${f}" width="${N}" height="${L}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),O=($,E,D,N=0,w=10)=>{let P=[],z=[];for(let R=0;R<c.length;R++){let Z=$(c[R]);if(!Array.isArray(Z)||Z.length<2)continue;let at=k(R)+N,yt=A(Z[1]),wt=A(Z[0]);P.push({x:at,yHi:yt,yLo:wt});let zt=Math.max(3,wt-yt),di=`${c[R].names?.[t]||c[R].names?.en||c[R].phase}: ${_(Z[0],e,x.dec)}\u2013${_(Z[1],e,x.dec)} ${x.unit}`;z.push(`<rect x="${(at-w/2).toFixed(1)}" y="${yt.toFixed(1)}" width="${w}" height="${zt.toFixed(1)}" rx="3" fill="${E}" stroke="${D}" stroke-width="1.2"><title>${M(di)}</title></rect>`)}let tt="";if(P.length>=2){let R=P.map(at=>`${at.x.toFixed(1)},${at.yHi.toFixed(1)}`).join(" "),Z=[...P].reverse().map(at=>`${at.x.toFixed(1)},${at.yLo.toFixed(1)}`).join(" ");tt=`<polygon points="${R} ${Z}" fill="${E}" fill-opacity="0.28" />`}return`${tt}${z.join("")}`},G="",j=[];if(i==="temp")G+=O($=>$.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),G+=O($=>$.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),j=[{color:"rgba(255, 152, 0, 0.85)",label:l.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:l.chart_night_temp||"Night \xB0C"}];else if(i==="rh"){G+=O(E=>E.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let $=c.map((E,D)=>Number.isFinite(E.hard_max_rh_pct)?`${k(D).toFixed(1)},${A(E.hard_max_rh_pct).toFixed(1)}`:null).filter(E=>!!E);$.length>=2&&(G+=`<polyline points="${$.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),j=[{color:"rgba(33, 150, 243, 0.85)",label:l.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:l.chart_rh_cap||"Max RH cap",dashed:!0}]}else i==="dli"?(G+=O($=>$.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),j=[{color:"rgba(230, 162, 0, 0.92)",label:l.chart_target_band||"Target band"}]):(G+=O($=>$.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),j=[{color:"rgba(76, 175, 80, 0.88)",label:l.chart_target_band||"Target band"}]);let W="",et=[];if(Array.isArray(n)&&n.length>0)n.forEach(($,E)=>{let D=$?.phase?c.findIndex(w=>w.phase===$.phase):-1,N=$?.live?.[x.key];D>=0&&typeof N=="number"&&Number.isFinite(N)&&et.push({name:$.name||l.chart_live_marker||"Live",phaseIdx:D,val:N,color:Ie(E)})});else{let $=r?c.findIndex(D=>D.phase===r):-1,E=o?.[x.key];$>=0&&typeof E=="number"&&Number.isFinite(E)&&et.push({name:o?.tentName||l.chart_live_marker||"Live",phaseIdx:$,val:E,color:Ie(0)})}let y=new Map;for(let $ of et){let E=y.get($.phaseIdx)||[];E.push($),y.set($.phaseIdx,E)}for(let $ of y.values()){let E=Math.min(16,(I-10)/Math.max(1,$.length));$.forEach((D,N)=>{let w=(N-($.length-1)/2)*E,P=k(D.phaseIdx)+w,z=A(D.val),tt=`${_(D.val,e,x.dec)} ${x.unit}`,Z=z<f+22||$.length>1&&N%2===1?Math.min(f+L-4,z+16):Math.max(f+10,z-10);W+=`
        <g>
          <title>${M(D.name)}: ${M(tt)}</title>
          <circle cx="${P.toFixed(1)}" cy="${z.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${D.color}" stroke-width="2.5" />
          <circle cx="${P.toFixed(1)}" cy="${z.toFixed(1)}" r="2.6" fill="${D.color}" />
          <text x="${P.toFixed(1)}" y="${Z.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${M(tt)}</text>
        </g>
      `,j.push({color:D.color,label:D.name,dot:!0})})}let V=c.map(($,E)=>{let D=$.names?.[t]||$.names?.en||$.phase,N=fa(D),w=F.has($.phase);return`<text x="${k(E).toFixed(1)}" y="${d-22}" text-anchor="middle" font-size="10" font-weight="${w?"700":"500"}" fill="${w?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${M(D)}</title>${M(N)}</text>`}).join(""),X=j.map($=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${$.dot?"chart-swatch-dot":""} ${$.dashed?"chart-swatch-dashed":""}" style="--swatch: ${$.color};"></span>
          ${M($.label)}
        </span>
      `).join(""),Y=`${l.chart_phase_title||"Phase targets"} (${x.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${h} ${d}" role="img" aria-label="${M(Y)}">
        ${S}
        ${C}
        ${G}
        ${W}
        ${V}
        <text x="${u}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${M(x.unit)}</text>
      </svg>
      <div class="chart-legend">${X}</div>
    </div>
  `}function Dr({airTemp:a,rh:i,leafOffset:t,sep:e=".",live:r=null,tentName:s=null,t:o={}}){let A=12.363636363636363,S=(R,Z)=>R<.4||Z<2?"rgba(244, 67, 54, 0.34)":R<=.8?"rgba(33, 150, 243, 0.32)":R<=1.2?"rgba(76, 175, 80, 0.36)":R<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",F="";for(let R=0;R<11;R++){let Z=85-(R+.5)*5;for(let at=0;at<10;at++){let yt=14+(at+.5)*2,wt=Dt(yt,Z,t),zt=(36+at*31.4).toFixed(1),Rt=(12+R*A).toFixed(1);F+=`<rect x="${zt}" y="${Rt}" width="${(31.4+.4).toFixed(1)}" height="${(A+.4).toFixed(1)}" fill="${S(wt.leafVpd,wt.spreadC)}" />`}}let C=R=>36+(bt(R,14,34)-14)/20*314,O=R=>12+(1-(bt(R,30,85)-30)/55)*136,G=[14,18,22,26,30,34].map(R=>`<text x="${C(R).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${R}\xB0</text>`).join(""),j=[30,50,70,85].map(R=>`<text x="31" y="${(O(R)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${R}%</text>`).join(""),W=s||o.chart_live_marker||"Live",et="",y=r?.temp,V=r?.rh,X=typeof y=="number"&&Number.isFinite(y)&&typeof V=="number"&&Number.isFinite(V);if(X){let R=C(y).toFixed(1),Z=O(V).toFixed(1);et=`<circle cx="${R}" cy="${Z}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${M(W)}: ${M(_(y,e,1))} \xB0C / ${M(_(V,e,0))}%</title></circle>`}let Y=C(a),$=O(i),E=Dt(a,i,t),D=`${_(E.leafVpd,e,2)} kPa`,N=54,w=Y+8+N>350?Y-8-N:Y+8,P=bt($-9,14,130),tt=[{color:"rgba(244, 67, 54, 0.55)",label:o.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:o.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:o.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:o.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:o.chart_vpd_high||">1.6"},...X?[{color:"var(--primary-color, #03a9f4)",label:W,dot:!0}]:[]].map(R=>`<span class="chart-legend-item"><span class="chart-swatch ${R.dot?"chart-swatch-dot":""}" style="--swatch: ${R.color};"></span>${M(R.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${M(o.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${F}
        <line x1="${Y.toFixed(1)}" y1="12" x2="${Y.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${$.toFixed(1)}" x2="350" y2="${$.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${et}
        <circle cx="${Y.toFixed(1)}" cy="${$.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${w.toFixed(1)}" y="${P.toFixed(1)}" width="${N}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(w+N/2).toFixed(1)}" y="${(P+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${M(D)}</text>
        ${G}
        ${j}
      </svg>
      <div class="chart-legend">${tt}</div>
    </div>
  `}function Nr({dli:a,targetBand:i=null,liveDli:t=null,tentName:e=null,sep:r=".",t:s={}}){let f=F=>10+bt(F,0,60)/60*340,b=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],v=b.map(F=>{let C=f(F.from),O=f(F.to)-C;return`<rect x="${C.toFixed(1)}" y="24" width="${O.toFixed(1)}" height="16" fill="${F.color}" />`}).join(""),L="";if(Array.isArray(i)&&i.length>=2){let F=f(i[0]),C=f(i[1]);L=`<rect x="${F.toFixed(1)}" y="22" width="${Math.max(4,C-F).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let I=e||s.chart_live_marker||"Live",T="",x=typeof t=="number"&&Number.isFinite(t);x&&(T=`<circle cx="${f(t).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${M(I)}: ${M(_(t,r,1))} mol/m\xB2/d</title></circle>`);let k=f(a),A=`${_(a,r,1)} mol/m\xB2/d`,S=x?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${M(I)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${M(s.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${v}</g>
        ${b.map(F=>`<text x="${((f(F.from)+f(F.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${F.label}</text>`).join("")}
        ${L}
        ${T}
        <line x1="${k.toFixed(1)}" y1="19" x2="${k.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${k.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${bt(k,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${M(A)}</text>
      </svg>
      ${S}
    </div>
  `}function zr({dayRh:a,nightRh:i,tentAh:t,roomAh:e,sep:r=".",t:s={}}){let d=A=>82-bt(A,0,100)/100*64,u=i>=75?"rgba(244, 67, 54, 0.72)":i>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",g=d(70),f=Math.max(20,t*1.15,e*1.15),b=A=>82-bt(A,0,f)/f*64,v=t-e,L=v>=1?"rgba(76, 175, 80, 0.72)":v>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",I=Math.max(2,82-d(a)),T=Math.max(2,82-d(i)),x=Math.max(2,82-b(t)),k=Math.max(2,82-b(e));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${M(s.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${M(s.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${g.toFixed(1)}" x2="164" y2="${g.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(g-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${d(a).toFixed(1)}" width="36" height="${I.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(d(a)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${M(_(a,r,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${M(s.chart_day_short||"Day")}</text>
        <rect x="98" y="${d(i).toFixed(1)}" width="36" height="${T.toFixed(1)}" rx="4" fill="${u}" />
        <text x="116" y="${(d(i)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${M(_(i,r,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${M(s.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${M(s.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${b(t).toFixed(1)}" width="36" height="${x.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(b(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${M(_(t,r,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${M(s.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${b(e).toFixed(1)}" width="36" height="${k.toFixed(1)}" rx="4" fill="${L}" />
        <text x="296" y="${(b(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${M(_(e,r,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${M(s.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function Hr({substrates:a,lang:i="en",sep:t=".",activeSub:e=null,activeEntries:r=null,liveZones:s=null,t:o={}}){let n=Array.isArray(a)?a:[];if(n.length===0)return"";let l=640,c=30,h=152,d=20,u=14,g=24,f=u+n.length*c+g,b=l-h-d,v=C=>h+bt(C,0,100)/100*b,L=new Set;if(Array.isArray(r)&&r.length>0){for(let C of r)if(Array.isArray(C?.substrates))for(let O of C.substrates)L.add(O)}else e&&L.add(e);let I=Array.isArray(s)?s:[],T=[0,25,50,75,100].map(C=>{let O=v(C).toFixed(1);return`
        <line x1="${O}" y1="${u}" x2="${O}" y2="${f-g}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${O}" y="${f-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}%</text>
      `}).join(""),x=[],k=0,A=n.map((C,O)=>{let G=u+O*c,j=L.has(C.substrate),W=C.names?.[i]||C.names?.en||C.substrate,et=Array.isArray(C.veg_vwc_pct)?C.veg_vwc_pct:[0,0],y=Array.isArray(C.flower_vwc_pct)?C.flower_vwc_pct:[0,0],V=v(et[0]),X=Math.max(4,v(et[1])-V),Y=v(y[0]),$=Math.max(4,v(y[1])-Y),E=I.filter(N=>N.substrate===C.substrate&&typeof N.vwc=="number"&&Number.isFinite(N.vwc)),D=E.map((N,w)=>{let P=Ie(k++),z=N.label||N.name||o.chart_live_marker||"Live";x.push({color:P,label:z,dot:!0});let tt=v(N.vwc).toFixed(1),R=E.length>1?(w-(E.length-1)/2)*5:0,Z=(G+c/2+R).toFixed(1);return`<circle cx="${tt}" cy="${Z}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${P}" stroke-width="2.2"><title>${M(z)}: ${M(_(N.vwc,t,1))}% VWC</title></circle>`}).join("");return`
        ${j?`<rect x="2" y="${G+2}" width="${l-4}" height="${c-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${h-8}" y="${G+18}" text-anchor="end" font-size="10.5" font-weight="${j?"700":"500"}" fill="${j?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${M(W)}</text>
        <rect x="${V.toFixed(1)}" y="${G+6}" width="${X.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${M(o.chart_vwc_veg||"Veg VWC")}: ${M(_(et[0],t))}\u2013${M(_(et[1],t))}%</title></rect>
        <rect x="${Y.toFixed(1)}" y="${G+16}" width="${$.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${M(o.chart_vwc_flower||"Flower VWC")}: ${M(_(y[0],t))}\u2013${M(_(y[1],t))}%</title></rect>
        ${D}
      `}).join(""),F=[{color:"rgba(76, 175, 80, 0.72)",label:o.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:o.chart_vwc_flower||"Flower VWC"},...x].map(C=>`<span class="chart-legend-item"><span class="chart-swatch ${C.dot?"chart-swatch-dot":""}" style="--swatch: ${C.color};"></span>${M(C.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${l} ${f}" role="img" aria-label="${M(o.chart_vwc_title||"Substrate VWC corridors")}">
        ${T}
        ${A}
      </svg>
      <div class="chart-legend">${F}</div>
    </div>
  `}var Fe=["dli","vpd","night","ec"];function Or({loc:a,calcKind:i,inputs:t,activeCtx:e,hasLive:r,calcDirty:s,live:o,callbacks:n}){let l=a.ui,c=kr(t,a,e),{sep:h,isRev:d,metrics:u,mix:g}=c,f=e?.name||null,b=Fe.includes(i)?i:"dli",v=x=>k=>{let A=k.target;if(!A)return;let S=Number(A.value);Number.isFinite(S)&&n.onSliderInput(x,S)},L=e?.name?` (${e.name})`:"",I=[{key:"dli",label:l.calc_tabs?.dli||"\u2600\uFE0F PPFD \u2194 DLI"},{key:"vpd",label:l.calc_tabs?.vpd||"\u{1F321}\uFE0F Leaf VPD & Dew Point"},{key:"night",label:l.calc_tabs?.night||"\u{1F319} Night-Spike & Intake"},{key:"ec",label:l.calc_tabs?.ec||"\u{1F4A7} EC / PPM & RO Mix"}],T;if(b==="dli"){let x=Nr({dli:c.dli,targetBand:e?.targets?.dli,liveDli:o?.dli,tentName:f,sep:h,t:l});T=p`
      <div class="panel-card calc-single-panel" data-calc-panel="dli">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${l.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${d?"":"active"}"
              aria-pressed=${d?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>n.onSelectDliMode("ppfd_to_dli")}
            >
              ${l.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${d?"active":""}"
              aria-pressed=${d?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>n.onSelectDliMode("dli_to_ppfd")}
            >
              ${l.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="preset-row">
              ${[12,18,20].map(k=>{let A=k===12?l.calc_preset_12:k===18?l.calc_preset_18:l.calc_preset_20;return p`
                  <button
                    type="button"
                    class="mini-btn ${t.hours===k?"active":""}"
                    aria-pressed=${t.hours===k?"true":"false"}
                    data-hours=${k}
                    @click=${()=>n.onSelectHoursPreset(k)}
                  >
                    ${A}
                  </button>
                `})}
            </div>
            ${d?p`
                  <label class="slider-row" for="in-target-dli">
                    <span>${l.calc_target_dli}</span>
                    <strong id="out-target-dli">
                      ${_(t.targetDli,h,0)} mol/m²/d
                    </strong>
                  </label>
                  <input
                    id="in-target-dli"
                    type="range"
                    min="10"
                    max="60"
                    step="1"
                    .value=${String(t.targetDli)}
                    @input=${v("targetDli")}
                  />
                `:p`
                  <label class="slider-row" for="in-ppfd">
                    <span>${l.calc_ppfd}</span>
                    <strong id="out-ppfd">${t.ppfd}</strong>
                  </label>
                  <input
                    id="in-ppfd"
                    type="range"
                    min="100"
                    max="1400"
                    step="10"
                    .value=${String(t.ppfd)}
                    @input=${v("ppfd")}
                  />
                `}
            <label class="slider-row" for="in-hours">
              <span>${l.calc_hours}</span>
              <strong id="out-hours">${_(t.hours,h)} h</strong>
            </label>
            <input
              id="in-hours"
              type="range"
              min="6"
              max="24"
              step="1"
              .value=${String(t.hours)}
              @input=${v("hours")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${d?l.calc_req_ppfd:l.calc_dli_out}</div>
                <div class="metric-value" id="out-dli">
                  ${d?p`${c.effPpfd} <small>µmol/m²/s</small>`:p`${_(c.dli,h,1)} <small>mol/m²/d</small>`}
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_lux_est}</div>
                <div class="metric-value" id="out-lux">${c.luxStr} <small>lx</small></div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-dli-badge" class="badge ${c.dliState.cls}">
                ${c.dliState.text}
              </span>
              ${c.dliTentBadge?p`<span id="out-dli-tent-badge" class="badge ${c.dliTentBadge.cls}">
                    ${c.dliTentBadge.text}
                  </span>`:m}
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="dli">${_t(x)}</div>
        </div>
      </div>
    `}else if(b==="vpd"){let x=Dr({airTemp:t.airTemp,rh:t.rh,leafOffset:t.leafOffset,sep:h,live:o,tentName:f,t:l});T=p`
      <div class="panel-card calc-single-panel" data-calc-panel="vpd">
        <div class="panel-title">${l.calc_vpd_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-air-temp">
              <span>${l.calc_air_temp}</span>
              <strong id="out-air-temp">${_(t.airTemp,h,1)} °C</strong>
            </label>
            <input
              id="in-air-temp"
              type="range"
              min="14"
              max="34"
              step="0.5"
              .value=${String(t.airTemp)}
              @input=${v("airTemp")}
            />
            <label class="slider-row" for="in-rh">
              <span>${l.calc_rh}</span>
              <strong id="out-rh">${t.rh}%</strong>
            </label>
            <input
              id="in-rh"
              type="range"
              min="30"
              max="85"
              step="1"
              .value=${String(t.rh)}
              @input=${v("rh")}
            />
            <label class="slider-row" for="in-leaf-offset">
              <span>${l.calc_leaf_offset}</span>
              <strong id="out-leaf-offset">
                ${t.leafOffset>0?"+":""}${_(t.leafOffset,h,1)} °C
              </strong>
            </label>
            <input
              id="in-leaf-offset"
              type="range"
              min="-3"
              max="1"
              step="0.5"
              .value=${String(t.leafOffset)}
              @input=${v("leafOffset")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${l.calc_leaf_vpd}</div>
                <div class="metric-value" id="out-vpd">
                  ${_(u.leafVpd,h,2)} <small>kPa</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_leaf_temp}</div>
                <div class="metric-value" id="out-leaf-temp">
                  ${_(u.leafTempC,h,1)} <small>°C</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_dew_point}</div>
                <div class="metric-value" id="out-dp">
                  ${_(u.dewPointC,h,1)} <small>°C</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_dp_spread}</div>
                <div class="metric-value" id="out-spread">
                  ${_(u.spreadC,h,1)} <small>°C</small>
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
                  </span>`:m}
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="vpd">${_t(x)}</div>
        </div>
      </div>
    `}else if(b==="night"){let x=zr({dayRh:t.rh,nightRh:c.nightRh,tentAh:c.tentAh,roomAh:c.roomAh,sep:h,t:l});T=p`
      <div class="panel-card calc-single-panel" data-calc-panel="night">
        <div class="panel-title">${l.calc_night_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-night-temp">
              <span>${l.calc_night_temp}</span>
              <strong id="out-night-temp">${_(t.nightTemp,h,1)} °C</strong>
            </label>
            <input
              id="in-night-temp"
              type="range"
              min="14"
              max="26"
              step="0.5"
              .value=${String(t.nightTemp)}
              @input=${v("nightTemp")}
            />
            <label class="slider-row" for="in-room-temp">
              <span>${l.calc_room_temp}</span>
              <strong id="out-room-temp">${_(t.roomTemp,h,1)} °C</strong>
            </label>
            <input
              id="in-room-temp"
              type="range"
              min="12"
              max="30"
              step="0.5"
              .value=${String(t.roomTemp)}
              @input=${v("roomTemp")}
            />
            <label class="slider-row" for="in-room-rh">
              <span>${l.calc_room_rh}</span>
              <strong id="out-room-rh">${t.roomRh}%</strong>
            </label>
            <input
              id="in-room-rh"
              type="range"
              min="25"
              max="85"
              step="1"
              .value=${String(t.roomRh)}
              @input=${v("roomRh")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${l.calc_night_rh_out}</div>
                <div class="metric-value" id="out-night-rh">
                  ${_(c.nightRh,h,1)} <small>%</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_delta_ah}</div>
                <div class="metric-value" id="out-delta-ah">
                  ${c.deltaAh>=0?"+":""}${_(c.deltaAh,h,1)}
                  <small>g/m³</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_tent_ah}</div>
                <div class="metric-value" id="out-tent-ah">
                  ${_(c.tentAh,h,1)} <small>g/m³</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_room_ah}</div>
                <div class="metric-value" id="out-room-ah">
                  ${_(c.roomAh,h,1)} <small>g/m³</small>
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
          </div>
          <div class="calc-visual" data-chart-slot="night">${_t(x)}</div>
        </div>
      </div>
    `}else{let x=Math.max(0,Math.min(100,Math.round(g.tapPct))),k=Math.max(0,100-x);T=p`
      <div class="panel-card calc-single-panel" data-calc-panel="ec">
        <div class="panel-title">${l.calc_ec_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="result-subhead" style="margin-top: 0;">
              ${l.calc_ec_ppm_heading||"EC \u2194 PPM Converter"}
            </div>
            <label class="slider-row" for="in-ec">
              <span>${l.calc_ec_in}</span>
              <strong id="out-ec">${_(t.ecVal,h,2)} mS/cm</strong>
            </label>
            <input
              id="in-ec"
              type="range"
              min="0"
              max="3.2"
              step="0.05"
              .value=${String(t.ecVal)}
              @input=${v("ecVal")}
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
          </div>
          <div class="calc-visual">
            <div class="result-subhead" style="margin-top: 0;">
              ${l.calc_ec_mix_heading||"Tap / RO Water Mix"}
            </div>
            <label class="slider-row" for="in-tap-ec">
              <span>${l.calc_tap_ec}</span>
              <strong id="out-tap-ec">${_(t.tapEc,h,2)} mS/cm</strong>
            </label>
            <input
              id="in-tap-ec"
              type="range"
              min="0.1"
              max="1.5"
              step="0.05"
              .value=${String(t.tapEc)}
              @input=${v("tapEc")}
            />
            <label class="slider-row" for="in-base-ec">
              <span>${l.calc_base_ec}</span>
              <strong id="out-base-ec">${_(t.baseEc,h,2)} mS/cm</strong>
            </label>
            <input
              id="in-base-ec"
              type="range"
              min="0.05"
              max="0.8"
              step="0.05"
              .value=${String(t.baseEc)}
              @input=${v("baseEc")}
            />
            <label class="slider-row" for="in-mix-l">
              <span>${l.calc_volume_l}</span>
              <strong id="out-mix-l">${t.mixLiters} L</strong>
            </label>
            <input
              id="in-mix-l"
              type="range"
              min="1"
              max="100"
              step="1"
              .value=${String(t.mixLiters)}
              @input=${v("mixLiters")}
            />
            <div class="mix-ratio-bar" aria-hidden="true">
              <div class="mix-seg-tap" style=${`width: ${x}%`}>
                ${x>=18?`${x}%`:""}
              </div>
              <div class="mix-seg-ro" style=${`width: ${k}%`}>
                ${k>=18?`${k}%`:""}
              </div>
            </div>
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${l.calc_tap_out}</div>
                <div class="metric-value" id="out-tap-l">
                  ${_(g.tapL,h,1)} <small>L</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_ro_out}</div>
                <div class="metric-value" id="out-ro-l">
                  ${_(g.roL,h,1)} <small>L</small>
                </div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-mix-badge" class="badge badge-ok">${c.mixNote}</span>
            </div>
          </div>
        </div>
      </div>
    `}return p`
    <div class="calc-toolbar" data-calc-toolbar>
      <div class="calc-subnav" role="group" aria-label=${l.tabs.calculators||"Calculators"}>
        ${I.map(x=>p`
            <button
              type="button"
              class="pill ${b===x.key?"active":""}"
              aria-pressed=${b===x.key?"true":"false"}
              data-calc=${x.key}
              @click=${()=>n.onSelectCalcKind(x.key)}
            >
              ${x.label}
            </button>
          `)}
      </div>
      ${r&&s?p`
            <button
              type="button"
              class="mini-btn"
              id="btn-reset-live"
              @click=${()=>n.onResetLive()}
            >
              ↺ ${l.calc_reset_live||"Reset to live values"}${L}
            </button>
          `:m}
    </div>
    ${T}
  `}function Kr(a){return a.toLowerCase().replace(/[-–—_/\u00a0]+/g," ").replace(/\s+/g," ").trim()}function Ur(a){return a.replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/ß/g,"ss").normalize("NFD").replace(/[\u0300-\u036f]/g,"")}function Br(a){return a.normalize("NFD").replace(/[\u0300-\u036f]/g,"")}function oe(a,i){let t=Kr(i);if(!t)return!0;let e=Kr(a);if(e.includes(t))return!0;let r=Ur(t);if(Ur(e).includes(r))return!0;let s=Br(t);return Br(e).includes(s)}function Gr(a){let i=Array.isArray(a.glossary)?a.glossary:[],t=new Set,e=[];for(let r of i)r.cat&&!t.has(r.cat)&&(t.add(r.cat),e.push(r.cat));return e}function _a(a,i){let t=i||"en";return[...a].sort((e,r)=>e.term.localeCompare(r.term,t,{sensitivity:"base"}))}function ba({loc:a,handbookMode:i,search:t,glossaryCategoryIdx:e=null}){if(i==="glossary"){let o=Array.isArray(a.glossary)?a.glossary:[],n=Gr(a),l=e!==null&&e>=0&&e<n.length?n[e]:null;return{matched:o.filter(h=>l&&h.cat!==l?!1:oe([h.term,h.def,h.cat].join(" "),t)).length,total:o.length}}let r=Array.isArray(a.chapters)?a.chapters:[];return{matched:r.filter(o=>oe([o.num,o.title,o.keywords||"",...o.points||[]].join(" "),t)).length,total:r.length}}function Wr({loc:a,handbookMode:i,search:t,glossaryCategoryIdx:e,docsUrl:r,callbacks:s}){let o=a.ui,n=i==="glossary",l=Array.isArray(a.chapters)?a.chapters:[],c=Array.isArray(a.glossary)?a.glossary:[],h=Gr(a),d=e!==null&&e>=0&&e<h.length?e:null,u=d!==null?h[d]:null,g=n?o.glossary_search_placeholder.replace("{count}",String(c.length)):o.search_placeholder,f=o.hb_chapters.replace("{count}",String(l.length)),b=o.hb_glossary.replace("{count}",String(c.length)),v=a.glossary_file||"glossary.md",L=ba({loc:a,handbookMode:i,search:t,glossaryCategoryIdx:d}),I;if(n){let x=_a(c,a.number_locale).filter(k=>u&&k.cat!==u?!1:oe([k.term,k.def,k.cat].join(" "),t));I=x.length>0?x.map(k=>p`
              <article class="glossary-row" data-glossary-term=${k.term}>
                <div class="glossary-row-head">
                  <div class="glossary-row-title">
                    <strong class="glossary-term">${k.term}</strong>
                    <span class="badge badge-soft">${k.cat}</span>
                  </div>
                  <a
                    class="link-btn glossary-row-link"
                    href=${r(k.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${o.read_chapter} ↗</a
                  >
                </div>
                <p class="glossary-def">${k.def}</p>
              </article>
            `):p`<p class="hint" style="padding: 10px 0;">${o.no_glossary_matches}</p>`}else{let T=l.filter(x=>oe([x.num,x.title,x.keywords||"",...x.points||[]].join(" "),t));I=T.length>0?T.map(x=>p`
              <article class="chapter-row" data-chapter-num=${x.num}>
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${x.num}</span>
                    <strong>${x.title}</strong>
                  </span>
                  <a
                    class="link-btn"
                    href=${r(x.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${o.read_chapter} ↗</a
                  >
                </div>
                <ul class="clean-list chapter-points">
                  ${(x.points||[]).map(k=>p`<li>${k}</li>`)}
                </ul>
              </article>
            `):p`<p class="hint" style="padding: 10px 0;">${o.no_matches}</p>`}return p`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${n?"":"active"}"
          aria-pressed=${n?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>s.onSelectHandbookMode("chapters")}
        >
          ${f}
        </button>
        <button
          type="button"
          class="pill ${n?"active":""}"
          aria-pressed=${n?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>s.onSelectHandbookMode("glossary")}
        >
          ${b}
        </button>
      </div>
      <div class="search-bar-row">
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label=${g}
          placeholder=${g}
          .value=${t}
          @input=${T=>{let x=T.target;x&&s.onSearchInput(x.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${L.matched} / ${L.total}
        </span>
      </div>
      ${n&&h.length>1?p`
            <div
              class="glossary-cat-pills"
              role="group"
              aria-label=${o.hb_glossary.replace("{count}",String(c.length))}
            >
              <button
                type="button"
                class="mini-btn ${d===null?"active":""}"
                aria-pressed=${d===null?"true":"false"}
                data-glossary-cat="all"
                @click=${()=>s.onSelectGlossaryCategory(null)}
              >
                ${o.glossary_cat_all||"All"}
              </button>
              ${h.map((T,x)=>p`
                  <button
                    type="button"
                    class="mini-btn ${d===x?"active":""}"
                    aria-pressed=${d===x?"true":"false"}
                    data-glossary-cat=${String(x)}
                    @click=${()=>s.onSelectGlossaryCategory(x)}
                  >
                    ${T}
                  </button>
                `)}
            </div>
          `:m}
      <div class="chapter-list" data-search-results>${I}</div>
      ${n?p`
            <p class="hint" style="margin-top: 12px;">
              <a
                class="link-btn"
                href=${r(v)}
                target="_blank"
                rel="noopener noreferrer"
                >${o.open_glossary} ↗</a
              >
            </p>
          `:m}
    </div>
  `}var Zt=class extends Ct{};Zt.directiveName="unsafeSVG",Zt.resultType=2;var je=se(Zt);var va=["M60 74 C56 64 53 56 51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 C67 56 64 64 60 74 Z","M58 74 C49 66 42 58 37 52 L40 50 L33 43 L36 41 L29 34 L32 32 L26 28 L21 24 L29 26 L31 23 L37 29 L39 27 L45 34 L47 32 L52 42 L54 41 C56 50 58 62 58 74 Z","M62 74 C71 66 78 58 83 52 L80 50 L87 43 L84 41 L91 34 L88 32 L94 28 L99 24 L91 26 L89 23 L83 29 L81 27 L75 34 L73 32 L68 42 L66 41 C64 50 62 62 62 74 Z","M57 75 C46 74 36 71 28 67 L30 65 L22 62 L24 59 L17 57 L11 53 L19 53 L21 51 L29 53 L31 51 L39 55 L41 53 C48 58 53 66 57 75 Z","M63 75 C74 74 84 71 92 67 L90 65 L98 62 L96 59 L103 57 L109 53 L101 53 L99 51 L91 53 L89 51 L81 55 L79 53 C72 58 67 66 63 75 Z"],xa=["M60 73 Q60 44 60 15","M58 73 Q42 51 24 27","M62 73 Q78 51 96 27","M57 74 Q36 65 15 54","M63 74 Q84 65 105 54"],ya=["M60 58 L54 51 M60 58 L66 51","M60 47 L53 40 M60 47 L67 40","M60 36 L55 30 M60 36 L65 30","M60 26 L57 21 M60 26 L63 21","M47 58 L39 54 M47 58 L46 49","M39 47 L31 44 M39 47 L38 38","M31 36 L26 34 M31 36 L32 30","M73 58 L81 54 M73 58 L74 49","M81 47 L89 44 M81 47 L82 38","M89 36 L94 34 M89 36 L88 30","M41 66 L34 66 M41 66 L38 60","M28 60 L22 60 M28 60 L26 55","M79 66 L86 66 M79 66 L82 60","M92 60 L98 60 M92 60 L94 55"];function st(a){let i=a.veinWidth??1.25,t=a.lateralWidth??.65,e=a.lateralOpacity??.68,r=a.petioleColor??a.stroke,s=a.defs?`<defs>${a.defs}</defs>`:"",o=va.map(c=>`<path d="${c}" fill="${a.fill}" stroke="${a.stroke}" stroke-width="1.15" stroke-linejoin="round"/>`).join(""),n=xa.map(c=>`<path d="${c}" stroke="${a.veinColor}" stroke-width="${i}" stroke-linecap="round" fill="none"/>`).join(""),l=ya.map(c=>`<path d="${c}" stroke="${a.veinColor}" stroke-width="${t}" stroke-linecap="round" fill="none" opacity="${e}"/>`).join("");return`${s}${a.underlay??""}<path d="M60 73 Q60.5 83 59.5 91" stroke="${r}" stroke-width="2.5" stroke-linecap="round" fill="none"/>${o}${n}${l}${a.extra??""}`}function qr(a){let i="#2e9e5b",t="rgba(46, 158, 91, 0.22)",e="#7b8d81",r=a==="lower"||a==="whole"?i:e,s=a==="upper"||a==="whole"?i:e,o=a==="flowers"||a==="whole"?"#d99b26":e,n=a==="whole"?i:e,l="";return a==="lower"?l=`<ellipse cx="24" cy="40" rx="20" ry="7.5" fill="${t}"/>`:a==="upper"?l=`<ellipse cx="24" cy="24" rx="18" ry="7" fill="${t}"/>`:a==="flowers"?l='<ellipse cx="24" cy="11.5" rx="9" ry="9" fill="rgba(217, 155, 38, 0.24)"/>':a==="whole"&&(l=`<ellipse cx="24" cy="28" rx="20" ry="22" fill="${t}"/>`),`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      ${l}
      <path d="M13 51 L15.5 61 H32.5 L35 51 Z" fill="none" stroke="${e}" stroke-width="1.5" stroke-linejoin="round"/>
      <line x1="11.5" y1="51" x2="36.5" y2="51" stroke="${e}" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M24 51 L24 14" stroke="${n}" stroke-width="2" stroke-linecap="round"/>
      <path d="M24 39 L15 34 M24 39 L33 34 M24 25 L16 21 M24 25 L32 21" stroke="${n}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M24 4 C27 7 29.5 11 28 16 C26.5 18 21.5 18 20 16 C18.5 11 21 7 24 4 Z" fill="${o}" opacity="0.95"/>
      <path d="M21 13 C18 11 17 13 19 16 M27 13 C30 11 31 13 29 16" stroke="${o}" stroke-width="1.3" stroke-linecap="round" fill="none"/>
      <path d="M23 24 C15 19 10 20 7 24 L11 25 L9 27 C14 27 19 26 23 24 Z" fill="${s}"/>
      <path d="M25 24 C33 19 38 20 41 24 L37 25 L39 27 C34 27 29 26 25 24 Z" fill="${s}"/>
      <path d="M23 39 C13 34 8 36 4 41 L9 41.5 L7 44 C13 44 19 42 23 39 Z" fill="${r}"/>
      <path d="M25 39 C35 34 40 36 44 41 L39 41.5 L41 44 C35 44 29 42 25 39 Z" fill="${r}"/>
      ${a==="pests"?`<circle cx="32" cy="34" r="9.5" fill="rgba(217, 83, 79, 0.14)" stroke="#d9534f" stroke-width="1.5"/>
         <line x1="39" y1="41" x2="45" y2="47" stroke="#d9534f" stroke-width="2.2" stroke-linecap="round"/>
         <circle cx="30" cy="32" r="1.4" fill="#d9534f"/>
         <circle cx="35" cy="36" r="1.2" fill="#d9534f"/>
         <circle cx="29" cy="37" r="1" fill="#d9534f"/>`:""}
    </svg>
  `}function Vr(a){let i=`fg-${a}`,t="";switch(a){case"n_def":t=st({defs:`<radialGradient id="${i}-bg" cx="50%" cy="76%" r="72%">
          <stop offset="0%" stop-color="#a8ba45"/>
          <stop offset="55%" stop-color="#d8cd4e"/>
          <stop offset="100%" stop-color="#efe06a"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#8c8427",veinColor:"#a89f36",veinWidth:1.15});break;case"mg_def":t=st({defs:`<radialGradient id="${i}-bg" cx="50%" cy="68%" r="68%">
          <stop offset="0%" stop-color="#87b848"/>
          <stop offset="48%" stop-color="#dfc443"/>
          <stop offset="100%" stop-color="#e5b835"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#296935",veinColor:"#1d6b2f",veinWidth:2.05,lateralWidth:1.1,lateralOpacity:.92});break;case"k_def":t=st({defs:`<radialGradient id="${i}-bg" cx="50%" cy="64%" r="62%">
          <stop offset="0%" stop-color="#3c8e4b"/>
          <stop offset="68%" stop-color="#589f52"/>
          <stop offset="86%" stop-color="#d49635"/>
          <stop offset="100%" stop-color="#b84a1c"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#8f3714",veinColor:"#286432",petioleColor:"#316939",extra:'<path d="M51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 M29 34 L26 28 L21 24 L29 26 L31 23 M91 34 L94 28 L99 24 L91 26 L89 23 M17 57 L11 53 L19 53 M103 57 L109 53 L101 53" stroke="#9e3d14" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'});break;case"p_def":t=st({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#225247"/>
          <stop offset="55%" stop-color="#2b6152"/>
          <stop offset="100%" stop-color="#1e4942"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#183832",veinColor:"#48375c",petioleColor:"#6d3b6e",extra:'<g opacity="0.82"><ellipse cx="59" cy="39" rx="5.5" ry="7.5" fill="#6f3e73"/><ellipse cx="42" cy="49" rx="5" ry="3.8" fill="#7c4738"/><ellipse cx="77" cy="48" rx="5.2" ry="3.8" fill="#6f3e73"/><ellipse cx="32" cy="60" rx="4" ry="2.8" fill="#5e3263"/><ellipse cx="86" cy="59" rx="4.2" ry="2.8" fill="#7c4738"/></g>'});break;case"ca_def":t=st({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#53a458"/>
          <stop offset="100%" stop-color="#3c8646"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#265c2e",veinColor:"#2d6d37",extra:'<g><circle cx="57" cy="33" r="4.1" fill="#d9c64a" opacity="0.55"/><circle cx="57" cy="33" r="2.7" fill="#8f3816"/><circle cx="63" cy="46" r="3.6" fill="#d9c64a" opacity="0.5"/><circle cx="63" cy="46" r="2.3" fill="#7d2f12"/><circle cx="42" cy="47" r="3.8" fill="#d9c64a" opacity="0.5"/><circle cx="42" cy="47" r="2.5" fill="#993e1a"/><circle cx="77" cy="43" r="3.5" fill="#d9c64a" opacity="0.5"/><circle cx="77" cy="43" r="2.2" fill="#8f3816"/><circle cx="30" cy="59" r="3.1" fill="#d9c64a" opacity="0.5"/><circle cx="30" cy="59" r="2.0" fill="#7d2f12"/><circle cx="88" cy="58" r="3.2" fill="#d9c64a" opacity="0.5"/><circle cx="88" cy="58" r="2.1" fill="#943b18"/></g>'});break;case"fe_lock":t=st({defs:`<radialGradient id="${i}-bg" cx="50%" cy="62%" r="62%">
          <stop offset="0%" stop-color="#f7ea59"/>
          <stop offset="70%" stop-color="#f2dd46"/>
          <stop offset="100%" stop-color="#e3ca36"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#1d6b2d",veinColor:"#146627",veinWidth:2.15,lateralWidth:1.2,lateralOpacity:.95});break;case"s_def":t=st({defs:`<radialGradient id="${i}-bg" cx="50%" cy="74%" r="68%">
          <stop offset="0%" stop-color="#f0ec65"/>
          <stop offset="52%" stop-color="#d2e45c"/>
          <stop offset="100%" stop-color="#8ec458"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#6f8f2d",veinColor:"#a2b842",veinWidth:1.1});break;case"ph_fluct":t=st({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5da357"/>
          <stop offset="100%" stop-color="#428246"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#2d5c30",veinColor:"#2c6132",extra:'<path d="M55 26 Q64 29 63 42 Q54 39 55 26 Z" fill="#e0b234" opacity="0.9"/><path d="M38 42 Q49 41 47 51 Q37 51 38 42 Z" fill="#9c451d" opacity="0.85"/><path d="M72 41 Q84 39 83 50 Q72 52 72 41 Z" fill="#e0b234" opacity="0.88"/><circle cx="62" cy="54" r="3.4" fill="#823716" opacity="0.88"/><path d="M22 57 Q31 54 32 62 Q24 64 22 57 Z" fill="#c77a28" opacity="0.85"/>'});break;case"ec_burn":t=st({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3c8f49"/>
          <stop offset="100%" stop-color="#2c7539"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#1f5428",veinColor:"#266330",extra:'<g><path d="M57.5 20 L60 11 L62.5 20 Z" fill="#d9b23a"/><path d="M58.4 17.5 L60 11 L61.6 17.5 Z" fill="#7c2f10"/><path d="M27 29 L21 24 L29 25 Z" fill="#d9b23a"/><path d="M25.5 27.5 L21 24 L27.5 25 Z" fill="#7c2f10"/><path d="M93 29 L99 24 L91 25 Z" fill="#d9b23a"/><path d="M94.5 27.5 L99 24 L92.5 25 Z" fill="#7c2f10"/><path d="M18 56 L11 53 L19 52.5 Z" fill="#7c2f10"/><path d="M102 56 L109 53 L101 52.5 Z" fill="#7c2f10"/></g>'});break;case"pm":t=st({defs:`<radialGradient id="${i}-pm" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
          <stop offset="62%" stop-color="#ecf2ed" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#dce6de" stop-opacity="0"/>
        </radialGradient>`,fill:"#428b4d",stroke:"#23542b",veinColor:"#2a6333",extra:`<g><ellipse cx="59" cy="36" rx="9" ry="6.8" fill="url(#${i}-pm)"/><ellipse cx="44" cy="49" rx="8" ry="5.6" fill="url(#${i}-pm)"/><ellipse cx="77" cy="46" rx="8.5" ry="5.8" fill="url(#${i}-pm)"/><ellipse cx="30" cy="59" rx="6" ry="4" fill="url(#${i}-pm)"/><circle cx="59" cy="36" r="2.2" fill="#f7faf7"/><circle cx="77" cy="46" r="1.8" fill="#f7faf7"/></g>`});break;case"mites":t=st({fill:"#468d4f",stroke:"#24572c",veinColor:"#2c6634",extra:`<g fill="#f5e678"><circle cx="57" cy="27" r="1.1"/><circle cx="62" cy="31" r="1.2"/><circle cx="58" cy="36" r="1.0"/><circle cx="63" cy="41" r="1.1"/><circle cx="44" cy="43" r="1.1"/><circle cx="48" cy="48" r="1.2"/><circle cx="41" cy="49" r="1.0"/><circle cx="74" cy="43" r="1.1"/><circle cx="79" cy="48" r="1.2"/><circle cx="73" cy="51" r="1.0"/><circle cx="32" cy="58" r="1.1"/><circle cx="87" cy="58" r="1.1"/></g>
        <g stroke="#e6f0e9" stroke-width="0.75" opacity="0.86" fill="none"><path d="M46 62 Q60 56 74 62"/><path d="M48 66 Q60 61 72 66"/><path d="M51 56 L69 68 M69 56 L51 68"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12.5" rx="3.2" ry="4" fill="#c97228"/><circle cx="10.8" cy="11.5" r="0.9" fill="#4f290d"/><circle cx="13.2" cy="11.5" r="0.9" fill="#4f290d"/><path d="M9 10 L6 8 M9 12 L5.5 12 M9 14 L6 16 M15 10 L18 8 M15 12 L18.5 12 M15 14 L18 16" stroke="#7d4416" stroke-width="0.9" stroke-linecap="round"/></g>`});break;case"thrips":t=st({fill:"#438c4d",stroke:"#22542a",veinColor:"#2a6432",extra:`<path d="M56 26 Q63 32 58 41 Q64 47 59 55 M37 44 Q46 47 48 56 M76 41 Q82 47 74 56" stroke="#dce6ed" stroke-width="3.4" stroke-linecap="round" fill="none" opacity="0.88"/>
        <g fill="#1c2226"><circle cx="59" cy="31" r="1.0"/><circle cx="61" cy="44" r="1.1"/><circle cx="58" cy="52" r="0.9"/><circle cx="44" cy="49" r="1.0"/><circle cx="77" cy="48" r="1.0"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="1.6" ry="5.5" transform="rotate(28 12 12)" fill="#c9a536" stroke="#755c14" stroke-width="0.7"/></g>`});break;case"aphids":t=st({fill:"#489151",stroke:"#25592c",veinColor:"#2c6834",extra:`<g fill="#b5e346" stroke="#3c691c" stroke-width="0.75">
          <ellipse cx="59" cy="61" rx="2.4" ry="3.3"/><ellipse cx="64" cy="66" rx="2.3" ry="3.1"/><ellipse cx="55" cy="68" rx="2.2" ry="3.0"/><ellipse cx="61" cy="54" rx="2.1" ry="2.8"/><ellipse cx="57" cy="76" rx="1.9" ry="2.6"/>
        </g>
        <path d="M58 58 L56 56 M60 58 L62 56 M63 63 L61 61 M65 63 L67 61" stroke="#3c691c" stroke-width="0.7" stroke-linecap="round"/>
        <ellipse cx="75" cy="52" rx="3.2" ry="2.4" fill="#d9f0ff" stroke="#7fb9e0" stroke-width="0.7" opacity="0.9"/>`});break;case"whiteflies":t=st({fill:"#468f4f",stroke:"#25592c",veinColor:"#2b6734",extra:`<g fill="#ffffff" stroke="#8597a6" stroke-width="0.8" stroke-linejoin="round">
          <path d="M84 22 L93 16 L90 25 Z M84 22 L93 28 L90 19 Z"/>
          <path d="M25 22 L16 16 L19 25 Z M25 22 L16 28 L19 19 Z"/>
          <path d="M95 40 L103 35 L101 43 Z M95 40 L103 45 L101 37 Z"/>
          <path d="M18 42 L10 38 L12 45 Z M18 42 L10 47 L12 40 Z"/>
        </g>
        <g fill="#f0e48c"><circle cx="84" cy="22" r="1.2"/><circle cx="25" cy="22" r="1.2"/><circle cx="95" cy="40" r="1.1"/></g>`});break;case"broad_mites":t=`<defs><linearGradient id="${i}-sh" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#358546"/><stop offset="65%" stop-color="#75692c"/><stop offset="100%" stop-color="#5c4620"/>
      </linearGradient></defs>
      <path d="M52 86 L52 46" stroke="#245c2c" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M52 72 C42 54 44 31 57 18 C64 31 69 47 59 72 Z" fill="url(#${i}-sh)" stroke="#1d5227" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M51 68 C33 64 22 49 30 39 C38 45 45 54 51 68 Z" fill="#469452" stroke="#1d5227" stroke-width="1.35"/>
      <path d="M52 54 Q40 42 35 30 Q47 36 52 49" fill="#827031" stroke="#3f3616" stroke-width="1.2"/>
      <circle cx="82" cy="34" r="15" fill="#edf5ef" stroke="#266131" stroke-width="2.2"/>
      <circle cx="82" cy="34" r="12" fill="none" stroke="#a6c7ad" stroke-width="0.9" stroke-dasharray="2 2"/>
      <line x1="93" y1="45" x2="105" y2="57" stroke="#266131" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="82" cy="30" rx="4" ry="2.8" fill="#d9ba52" stroke="#856e1d" stroke-width="0.8"/>
      <text x="82" y="42.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="700" fill="#1d5227">60\xD7</text>`;break;case"light_stress":t=`<defs>
        <linearGradient id="${i}-bleach" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#60a85b"/><stop offset="55%" stop-color="#e3de6b"/><stop offset="100%" stop-color="#f7f4b2"/>
        </linearGradient>
      </defs>
      <rect x="34" y="7" width="52" height="5.5" rx="2.5" fill="#52606d" stroke="#2f3b45" stroke-width="1"/>
      <g stroke="#f0b429" stroke-width="1.8" stroke-linecap="round" opacity="0.9">
        <line x1="42" y1="15" x2="36" y2="29"/><line x1="54" y1="15" x2="52" y2="30"/><line x1="66" y1="15" x2="68" y2="30"/><line x1="78" y1="15" x2="84" y2="29"/>
      </g>
      <path d="M60 88 L60 52" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 60 C42 66 25 53 18 33 L24 38 L22 42 C33 52 46 54 60 51 Z" fill="#4f9c58" stroke="#24592b" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M60 60 C78 66 95 53 102 33 L96 38 L98 42 C87 52 74 54 60 51 Z" fill="url(#${i}-bleach)" stroke="#8c8224" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M36 53 L48 53 M72 53 L84 53" stroke="#2d6b35" stroke-width="0.9" opacity="0.6"/>`;break;case"n_tox":t=`<defs><linearGradient id="${i}-claw" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#19632c"/><stop offset="100%" stop-color="#0e3d1a"/>
      </linearGradient></defs>
      <path d="M60 88 L60 36" stroke="#12421e" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 44 C42 36 22 41 18 70 C24 58 31 53 38 54 C46 54 53 54 60 53 Z" fill="url(#${i}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M60 44 C78 36 98 41 102 70 C96 58 89 53 82 54 C74 54 67 54 60 53 Z" fill="url(#${i}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M36 44 Q46 42 54 46 M66 46 Q74 42 84 44" stroke="#75c787" stroke-width="1.2" stroke-linecap="round" fill="none" opacity="0.55"/>
      <path d="M60 36 C55 24 57 18 60 14 C63 18 65 24 60 36 Z" fill="#175927" stroke="#092910" stroke-width="1.2"/>`;break;case"wind_burn":t=`<path d="M66 88 L66 34" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M66 44 C82 37 97 39 105 46 C93 51 80 51 66 51 Z" fill="#4b9955" stroke="#24592b" stroke-width="1.4"/>
      <path d="M66 44 C50 38 39 51 45 69 C50 56 56 54 66 54 Z" fill="#34753d" stroke="#1b4a22" stroke-width="1.5"/>
      <path d="M66 58 C84 54 96 60 101 70 C90 67 78 65 66 64 Z" fill="#3e8747" stroke="#1f5226" stroke-width="1.35"/>
      <g stroke="#2980b9" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M10 34 H34 L28 29"/><path d="M8 48 H32 L26 43"/><path d="M12 62 H34 L28 57"/>
      </g>`;break;case"overwater":t=`<defs><linearGradient id="${i}-pot" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#3c6685"/><stop offset="100%" stop-color="#284861"/>
      </linearGradient></defs>
      <path d="M32 64 L36 89 H84 L88 64 Z" fill="url(#${i}-pot)" stroke="#1d384d" stroke-width="1.5" stroke-linejoin="round"/>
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
      <ellipse cx="92" cy="51.5" rx="7.8" ry="3.8" transform="rotate(14 92 51.5)" fill="#6ec071" stroke="#2c6b34" stroke-width="1.1"/>`;break;case"botrytis":t=`<defs><radialGradient id="${i}-rot" cx="50%" cy="50%" r="55%">
        <stop offset="0%" stop-color="#5e5248"/><stop offset="65%" stop-color="#87796c"/><stop offset="100%" stop-color="#a89b8d"/>
      </radialGradient></defs>
      <path d="M60 78 L60 91" stroke="#285c2d" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 12 C72 19 79 34 78 52 C77 65 73 74 68 78 H52 C47 74 43 65 42 52 C41 34 48 19 60 12 Z" fill="#468a4b" stroke="#235227" stroke-width="1.5"/>
      <path d="M46 28 C41 25 38 29 43 34 M74 28 C79 25 82 29 77 34 M43 56 C37 54 35 59 42 63 M77 58 C83 56 84 61 76 64" fill="#5aa35c" stroke="#235227" stroke-width="1.1"/>
      <ellipse cx="60" cy="48" rx="12.5" ry="16" fill="url(#${i}-rot)" stroke="#5c5046" stroke-width="1.1" stroke-dasharray="2.5 1.5"/>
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
      </g>`;break;default:t=st({fill:"#489451",stroke:"#25592c",veinColor:"#2c6834"})}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}function Zr({loc:a,zoneId:i,symptomId:t,docsUrl:e,activeCtx:r,live:s,canAskAi:o,callbacks:n}){let l=a.ui,c=a.decimal_sep||".",h=Array.isArray(a.triage_zones)?a.triage_zones:[],d=h.find(b=>b.id===i)||h[0];if(!d)return{template:m,zoneId:i,symptomId:t};let u=Array.isArray(d.symptoms)?d.symptoms:[],g=u.find(b=>b.id===t)||u[0];return g?{template:p`
    <div class="section-block">
      <div class="step-label">${l.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${je(qr(d.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${h.map(b=>p`
              <button
                type="button"
                class="pill ${b.id===d.id?"active":""}"
                aria-pressed=${b.id===d.id?"true":"false"}
                data-zone=${b.id}
                @click=${()=>n.onSelectZone(b.id,b.symptoms[0]?.id??"")}
              >
                ${b.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${l.diag_step2}</div>
      <div class="pill-row">
        ${u.map(b=>p`
            <button
              type="button"
              class="pill pill-sub ${b.id===g.id?"active":""}"
              aria-pressed=${b.id===g.id?"true":"false"}
              data-symptom=${b.id}
              @click=${()=>n.onSelectSymptom(b.id)}
            >
              ${b.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${l.diag_cause}</div>
            <div class="result-title">${g.cause}</div>
          </div>
          <span class="badge badge-accent">${g.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${je(Vr(g.id))}
            <div class="symptom-svg-caption">${l.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${l.diag_why}:</strong> ${g.why}
            </p>
            <div class="result-subhead">${l.diag_check}</div>
            <div data-live-slot="diag-live">
              ${Tr(r,s,g.id,l,c)}
            </div>
            <ul class="clean-list">
              ${g.check.map(b=>p`<li>${b}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${l.diag_action}</div>
        <p class="result-text">${g.action}</p>
        ${g.confused?p`
              <p class="result-text">
                <strong>${l.diag_confused}:</strong> ${g.confused}
              </p>
            `:m}
        <div class="result-footer">
          <span class="hint">${l.diag_note}</span>
          <div class="diag-footer-actions">
            ${o&&n.onAskAiAboutSymptom?p`
                  <button
                    type="button"
                    class="mini-btn diag-ask-ai-btn"
                    data-ask-ai-symptom=${g.id}
                    @click=${()=>n.onAskAiAboutSymptom?.(g)}
                  >
                    ✨ ${l.diag_ask_ai_btn||"Ask AI about this symptom \u2192"}
                  </button>
                `:m}
            <a
              class="link-btn"
              href=${e(g.chapter)}
              target="_blank"
              rel="noopener noreferrer"
              >${l.read_chapter} ↗</a
            >
          </div>
        </div>
      </div>
    </div>
  `,zoneId:d.id,symptomId:g.id}:{template:m,zoneId:d.id,symptomId:""}}function Yr(a){return a==="variable"?"badge-tier-4":a==="stepped"?"badge-tier-3":a==="on_off"?"badge-tier-2":a==="passive"?"badge-tier-1":"badge-tier-0"}function wa(a){return a==="P0"?"badge-danger":a==="P1"?"badge-warn":a==="P2"?"badge-info":"badge-soft"}function $a(a){return a==="core"?"imp-core":a==="high"?"imp-high":a==="situational"?"imp-situational":a==="not_needed"?"imp-not-needed":"imp-optional"}function ka(a){return a==="full"?"badge-tier-4":a==="precision"?"badge-tier-3":a==="starter"?"badge-tier-2":"badge-tier-0"}function Sa(a){return String(a||"\u2014").replace(/^[★●◐○—–-]\s*/u,"").trim()||"\u2014"}function Ca(a){return a==="core"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="core"
      >
        ${Q`<path d="M8 1.6l1.9 3.85 4.25.62-3.08 3 .73 4.23L8 11.3l-3.8 2 .73-4.23-3.08-3 4.25-.62z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />`}
      </svg>
    `:a==="high"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="high"
      >
        ${Q`<circle cx="8" cy="8" r="5" fill="currentColor" stroke="currentColor" stroke-width="1.8" />`}
      </svg>
    `:a==="situational"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="situational"
      >
        ${Q`<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="M8 3a5 5 0 0 0 0 10z" fill="currentColor" />`}
      </svg>
    `:a==="not_needed"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="not_needed"
      >
        ${Q`<line x1="3.5" y1="8" x2="12.5" y2="8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />`}
      </svg>
    `:p`
    <svg
      class="imp-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-imp-icon="optional"
    >
      ${Q`<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.8" />`}
    </svg>
  `}function Qr({loc:a,lang:i,reports:t,recipesUrl:e,docsUrl:r,callbacks:s}){let o=a.ui,n=a.decimal_sep||".",l=Array.isArray(t)?t:[],c=l.length>1,h=Array.isArray(a.chapters)&&a.chapters[0]?.file||"00-planning-and-setup-basics.md",d=o.setup_tiers||{},u=[{code:"T0",tier:"none",label:d.none||"Not configured"},{code:"T1",tier:"passive",label:d.passive||"Monitor only"},{code:"T2",tier:"on_off",label:d.on_off||"On / Off"},{code:"T3",tier:"stepped",label:d.stepped||"Stepped"},{code:"T4",tier:"variable",label:d.variable||"Variable / Loop"}];return p`
    <div class="section-block">
      ${c?p`<div class="panel-title">${o.setup_title}</div>`:m}
      <div class="tier-legend" aria-label=${o.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${o.setup_legend_title||"Control tiers:"}
        </span>
        ${u.map(g=>p`
            <span class="tier-legend-item">
              <span class="badge ${Yr(g.tier)}">${g.code}</span>
              ${g.label}
            </span>
          `)}
      </div>

      ${l.map((g,f)=>{let b=g.i18n?.[i]||g.i18n?.en||g,v=Array.isArray(b.capabilities)?b.capabilities:[],L=Array.isArray(b.recommendations)?b.recommendations:[],I=_(Number(g.observed_hours||0),n,1),T=_(Number(g.observed_hours||0),n,0),x=_(Number(g.warmup_hours||72),n,0),k;L.length>0?k=p`<span class="badge badge-warn">
            ${o.setup_status_recs.replace("{count}",String(L.length))}
          </span>`:g.warmup_complete?k=p`<span class="badge badge-ok">${o.setup_status_ok}</span>`:k=p`<span class="badge badge-soft">
            ${o.setup_status_warmup.replace("{observed}",I).replace("{warmup}",x)}
          </span>`;let A=c?g.growbox:o.setup_title;return p`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${A}</div>
              <div class="setup-header-badges">
                ${b.setup_stage_label?p`<span class="badge ${ka(g.setup_stage)}">
                      ${b.setup_stage_label}
                    </span>`:m}
                ${k}
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>${o.setup_col_importance||"Importance"}</th>
                    <th>${o.setup_col_subsystem}</th>
                    <th>${o.setup_col_tier}</th>
                    <th>${o.setup_col_details}</th>
                  </tr>
                </thead>
                <tbody>
                  ${v.map(S=>{let F=!!(S.tier&&S.tier!=="none"),C=S.importance==="not_needed"&&!F,O=S.tier_code?`${S.tier_code} \xB7 `:"",G=Sa(S.importance_label),j=m;if(S.advisor_status==="bottleneck"&&S.recommendation_code){let W=`rec-${f}-${S.recommendation_code}`;j=p`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${W}
                        @click=${()=>s.onScrollToRecommendation(W)}
                      >
                        ${o.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else S.advisor_status==="room_ok"&&S.advisor_status_label?j=p`<span class="setup-row-status setup-row-ok">
                        ${S.advisor_status_label}
                      </span>`:S.advisor_status==="not_needed"&&S.advisor_status_label&&(j=p`<span class="hint">
                        ${S.advisor_status_label}
                      </span>`);return p`
                      <tr class=${F?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${$a(S.importance)}">
                          <span class="setup-imp-wrap">
                            ${Ca(S.importance)}
                            <span>${G}</span>
                          </span>
                        </td>
                        <td><strong>${S.label||S.subsystem||""}</strong></td>
                        <td>
                          ${C?p`<span class="badge badge-tier-0">
                                ${G}
                              </span>`:p`<span class="badge ${Yr(S.tier)}">
                                ${`${O}${S.tier_label||S.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${S.detail||j!==m?p`${S.detail||""}${j}`:p`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${L.length>0?p`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${o.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${L.map(S=>p`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${f}-${S.code||""}`}
                          >
                            <span class="badge ${wa(S.priority)}">
                              ${S.priority||""}
                            </span>
                            <div>
                              <strong>${S.title||""}:</strong>
                              <span>${S.reason||""}</span>
                            </div>
                          </li>
                        `)}
                    </ul>
                  </div>
                `:m}

            ${g.warmup_complete?L.length===0?p`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${o.setup_all_good.replace("{observed}",T)}
                      </span>
                    </div>
                  `:m:p`
                  <div class="checklist-box">
                    <span class="hint">
                      ${o.setup_warmup_note.replace("{observed}",I).replaceAll("{warmup}",x)}
                    </span>
                  </div>
                `}
          </div>
        `})}

      <div class="result-footer">
        ${/^https?:\/\//i.test(e)?p`<a
              class="link-btn"
              href=${e}
              target="_blank"
              rel="noopener noreferrer"
              >${o.setup_recipes_link} ↗</a
            >`:m}
        <a
          class="link-btn"
          href=${r(h)}
          target="_blank"
          rel="noopener noreferrer"
          >${o.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function Jr({loc:a,lang:i,config:t,genetics:e,phaseMetric:r,phases:s,substrates:o,activeCtx:n,live:l,liveEntries:c,allLiveZones:h,callbacks:d}){let u=a.ui,g=a.decimal_sep||".",f=n?.phase||t.active_phase||null,b=t.active_substrate||null,v=Array.isArray(t.active_entries)?t.active_entries:null,L=!!(v&&v.length>=2),I=v?v.filter(y=>Array.isArray(y.deviations)&&y.deviations.length>0):[],T=e==="autoflower",x=Number(t.autoflower_hours_on)||18,k=Math.max(0,Math.round((24-x)*10)/10),A=`${_(x,g)}/${_(k,g)}`,S=u.targets_genetics_auto.replace("{sched}",A),F=s.some(y=>!!y.akf_rh_cap_active),C=u.live_actual_prefix||"Live",O=[{key:"vpd",label:u.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:u.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:u.chart_metric_rh||"RH %"},{key:"dli",label:u.chart_metric_dli||"DLI"}],G=jr({phases:s,metric:r,lang:i,sep:g,activePhase:f,activeEntries:v,live:l,liveEntries:c,t:u}),j=Hr({substrates:o,lang:i,sep:g,activeSub:b,activeEntries:v,liveZones:h.length?h:l?.zones||[],t:u}),W=n?.targets||{},et=l?.isLightsOn===!1&&W.night_temp_c?W.night_temp_c:W.day_temp_c;return p`
    <div class="section-block">
      ${I.length>0?p`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${u.deviations_title}
              </div>
              ${I.map(y=>p`
                  <div class="deviation-group">
                    <div class="deviation-tent">${y.name}</div>
                    <ul class="clean-list">
                      ${(y.deviations||[]).map(V=>{let X=V.i18n?.[i]||V.i18n?.en||{};return p`
                          <li>
                            <strong>${X.label||""}:</strong>
                            <code>${X.configured||""}</code>
                            <span class="hint">
                              (${u.deviations_rec} ${X.recommended||""} ·
                              ${X.source||""})
                            </span>
                          </li>
                        `})}
                    </ul>
                  </div>
                `)}
            </div>
          `:m}

      <div class="targets-bar">
        <div class="panel-title" style="margin-bottom: 0;">
          ${u.chart_phase_title||u.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${O.map(y=>p`
              <button
                type="button"
                class="mini-btn ${r===y.key?"active":""}"
                aria-pressed=${r===y.key?"true":"false"}
                data-chart-metric=${y.key}
                @click=${()=>d.onSelectPhaseMetric(y.key)}
              >
                ${y.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${_t(G)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${u.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${T?"":"active"}"
            aria-pressed=${T?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>d.onSelectGenetics("photoperiod")}
          >
            ${u.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${T?"active":""}"
            aria-pressed=${T?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>d.onSelectGenetics("autoflower")}
          >
            ${S}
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
            ${s.map(y=>{let V=v?v.filter(Rt=>Rt.phase===y.phase).map(Rt=>Rt.name):[],X=v?V.length>0:y.phase===f,Y=!!(l&&n&&n.phase===y.phase),$=L&&V.length>0?`${u.active_badge} \xB7 ${V.join(", ")}`:u.active_badge,E=y.names?.[i]||y.names?.en||y.phase,D=y.photoperiod_h===0?"0/24":T?A:`${_(y.photoperiod_h,g)}/${_(24-y.photoperiod_h,g)}`,N=`${_(y.day_temp_c[0],g)}\u2013${_(y.day_temp_c[1],g)}\xB0 / ${_(y.night_temp_c[0],g)}\u2013${_(y.night_temp_c[1],g)}\xB0`,w=`${_(y.target_rh_pct[0],g)}\u2013${_(y.target_rh_pct[1],g)}%${y.akf_rh_cap_active?"*":""}`,P=y.leaf_vpd_kpa?`${_(y.leaf_vpd_kpa[0],g,2)}\u2013${_(y.leaf_vpd_kpa[1],g,2)}`:"\u2014",z=y.dli_mol_m2_d?`${_(y.dli_mol_m2_d[0],g)}\u2013${_(y.dli_mol_m2_d[1],g)}`:"\u2014",tt=T?y.ppfd_auto||y.ppfd_18h:y.ppfd_12h||y.ppfd_18h,R=tt?`${tt[0]}\u2013${tt[1]}`:"\u2014",Z=Y&&l&&l.temp!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${J(l.temp,et??y.day_temp_c,1.5)}"
                          title=${et?`${u.live_target_prefix}: ${_(et[0],g,1)}\u2013${_(et[1],g,1)} \xB0C`:""}
                        >
                          ${C}: ${_(l.temp,g,1)} °C
                        </span>
                      </div>
                    `:m,at=Y&&l&&l.rh!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${Number.isFinite(W.max_rh_pct)&&l.rh>Number(W.max_rh_pct)?"badge-danger":J(l.rh,W.rh_pct??y.target_rh_pct,5)}"
                        >
                          ${C}: ${_(l.rh,g,0)}%
                        </span>
                      </div>
                    `:m,yt=Y&&l&&l.vpd!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${J(l.vpd,W.vpd_kpa??y.leaf_vpd_kpa,.2)}"
                        >
                          ${C}: ${_(l.vpd,g,2)} kPa
                        </span>
                      </div>
                    `:m,wt=Y&&l&&l.dli!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${Mr(l.dli,W.dli??y.dli_mol_m2_d)}"
                        >
                          ${C}: ${_(l.dli,g,1)} mol/m²/d
                        </span>
                      </div>
                    `:m,zt=Y&&l&&l.ppfd!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${J(l.ppfd,W.ppfd??tt,100)}"
                        >
                          ${C}: ${Math.round(l.ppfd)}
                        </span>
                      </div>
                    `:m;return p`
                <tr class=${X?"row-active":""}>
                  <td>
                    <strong>${E}</strong>
                    ${X?p` <span class="badge badge-ok">${$}</span>`:m}
                  </td>
                  <td><code>${D}</code></td>
                  <td>${N}${Z}</td>
                  <td>${w}${at}</td>
                  <td>${P}${yt}</td>
                  <td>${z}${wt}</td>
                  <td>${R}${zt}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${Lr(n,l,u,g)}
      ${F?p`<div class="hint" style="margin-top: 6px;">${u.targets_akf_note}</div>`:m}

      <div class="panel-title" style="margin-top: 16px;">${u.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${_t(j)}</div>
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
            ${o.map(y=>{let V=v?v.filter(P=>Array.isArray(P.substrates)&&P.substrates.includes(y.substrate)).map(P=>P.name):[],X=v?V.length>0:y.substrate===b,Y=L&&V.length>0?`${u.active_badge} \xB7 ${V.join(", ")}`:u.active_badge,$=y.names?.[i]||y.names?.en||y.substrate,E=y.i18n?.[i]||y.i18n?.en||{},D=E.ec_veg||"",N=E.ec_flower||"",w=D===N?D:`${D} / ${N}`;return p`
                <tr class=${X?"row-active":""}>
                  <td>
                    <strong>${$}</strong>
                    ${X?p` <span class="badge badge-ok">${Y}</span>`:m}
                  </td>
                  <td>
                    ${_(y.veg_vwc_pct[0],g)}–${_(y.veg_vwc_pct[1],g)}% /
                    ${_(y.flower_vwc_pct[0],g)}–${_(y.flower_vwc_pct[1],g)}%
                  </td>
                  <td>${y.pulse_seconds}s / ${y.soak_minutes}m</td>
                  <td><code>${E.ph_range||""}</code></td>
                  <td><code>${w}</code></td>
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
          ${u.drying_checklist_items.map(y=>p`<li>${y}</li>`)}
        </ul>
      </div>
    </div>
  `}var Xr="https://github.com/manndreas/kraut-control/blob/main/docs/guide",Ma="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",La="/kraut_control_static/field_guide_locale",Ta=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",Lt=new Map,De=new Map,ti="kraut_control_field_guide_state_v1",ei=["diagnostics","ai_check","calculators","targets","chapters","setup"];function Ne(a){return a.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var ze=class extends U{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._restoredTabFromSession=!1;this._aiStateByTent={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._hydrateSeq=0;this._failedLocaleKeys=new Set;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._calcKind="dli",this._handbookMode="chapters",this._glossaryCategoryIdx=null,this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._restoreSessionState()}static{this.styles=[it,It,xt,dt,Ar]}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_calcKind:{state:!0},_handbookMode:{state:!0},_glossaryCategoryIdx:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_sessionStorageKey(){let t=String(this._rawConfig.growbox||"").trim();return t?`${ti}:${Ne(t)}`:ti}_restoreSessionState(){try{let e=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(this._sessionStorageKey());if(!e)return;let r=JSON.parse(e);if(!r||typeof r!="object")return;if(typeof r.tab=="string"&&ei.includes(r.tab)&&(this._tab=r.tab,this._restoredTabFromSession=!0),typeof r.calcKind=="string"&&Fe.includes(r.calcKind)&&(this._calcKind=r.calcKind),(r.handbookMode==="chapters"||r.handbookMode==="glossary")&&(this._handbookMode=r.handbookMode),(r.glossaryCategoryIdx===null||typeof r.glossaryCategoryIdx=="number"&&Number.isInteger(r.glossaryCategoryIdx)&&r.glossaryCategoryIdx>=0)&&(this._glossaryCategoryIdx=r.glossaryCategoryIdx),typeof r.selectedTentIdx=="number"&&Number.isInteger(r.selectedTentIdx)&&r.selectedTentIdx>=0&&(this._selectedTentIdx=r.selectedTentIdx),typeof r.zoneId=="string"&&r.zoneId&&(this._zoneId=r.zoneId),typeof r.symptomId=="string"&&r.symptomId&&(this._symptomId=r.symptomId),typeof r.search=="string"&&(this._search=r.search),r.langManual&&typeof r.lang=="string"&&r.lang&&(this._lang=r.lang,this._langManual=!0),r.geneticsManual&&(r.genetics==="photoperiod"||r.genetics==="autoflower")&&(this._genetics=r.genetics,this._geneticsManual=!0),(r.dliMode==="ppfd_to_dli"||r.dliMode==="dli_to_ppfd")&&(this._dliMode=r.dliMode),(r.phaseChartMetric==="vpd"||r.phaseChartMetric==="temp"||r.phaseChartMetric==="rh"||r.phaseChartMetric==="dli")&&(this._phaseChartMetric=r.phaseChartMetric),typeof r.calcDirty=="boolean"&&(this._calcDirty=r.calcDirty),this._calcDirty){let s=o=>{let n=r[o];return typeof n=="number"&&Number.isFinite(n)?n:null};this._ppfd=s("_ppfd")??this._ppfd,this._targetDli=s("_targetDli")??this._targetDli,this._hours=s("_hours")??this._hours,this._airTemp=s("_airTemp")??this._airTemp,this._rh=s("_rh")??this._rh,this._leafOffset=s("_leafOffset")??this._leafOffset,this._nightTemp=s("_nightTemp")??this._nightTemp,this._roomTemp=s("_roomTemp")??this._roomTemp,this._roomRh=s("_roomRh")??this._roomRh,this._ecVal=s("_ecVal")??this._ecVal,this._tapEc=s("_tapEc")??this._tapEc,this._baseEc=s("_baseEc")??this._baseEc,this._mixLiters=s("_mixLiters")??this._mixLiters}if(r.aiStateByTent&&typeof r.aiStateByTent=="object"){for(let[s,o]of Object.entries(r.aiStateByTent))if(o&&typeof o=="object"){let n=o;this._aiStateByTent[s]={focus:typeof n.focus=="string"?n.focus:"",busy:!1,result:n.result??null,error:typeof n.error=="string"?n.error:null,selectedSections:Array.isArray(n.selectedSections)?n.selectedSections.filter(l=>typeof l=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let t=typeof window<"u"?window.sessionStorage:null;if(!t?.setItem)return;let e={};for(let[s,o]of Object.entries(this._aiStateByTent))e[s]={focus:o.focus||"",result:o.result??null,error:o.error??null,selectedSections:o.selectedSections?[...o.selectedSections]:null};let r={tab:this._tab,calcKind:this._calcKind,handbookMode:this._handbookMode,glossaryCategoryIdx:this._glossaryCategoryIdx,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:e,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};t.setItem(this._sessionStorageKey(),JSON.stringify(r))}catch{}}_aiState(t){let e=t?.entry_id||t?.name||"default";return this._aiStateByTent[e]||(this._aiStateByTent[e]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[e]}_availableAiSections(t){return Array.isArray(t.ai_sections)&&t.ai_sections.length>0?t.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(t,e){let r=this._aiState(t),s=this._availableAiSections(t),o=new Set(r.selectedSections!==null?r.selectedSections:s);o.has(e)?o.delete(e):o.add(e);let n=s.filter(l=>o.has(l));r.selectedSections=n.length===s.length?null:n,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(t,e){let r=this._aiState(t),s=Math.max(0,3-r.photos.length);if(s===0)return;let o=Array.from(e).slice(0,s),n=this._localeData()?.ui;for(let l of o){if(r.photos.length>=3)break;try{let c=await wr(l);if(r.photos.length>=3)break;r.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:l.name||"photo.jpg",previewUrl:c.previewUrl,base64:c.base64,mimeType:c.mimeType}),r.error=null}catch(c){let h=B(c);r.error=`${n?.ai_photo_error||"Could not attach photo:"} ${h}`}}this._aiRev+=1}_removeAiPhoto(t,e){let r=this._aiState(t);r.busy||(r.photos=r.photos.filter(s=>s.id!==e),this._aiRev+=1)}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(t=>String(t).trim().toLowerCase()):["en","de"]}_normalizeLang(t){let e=this._availableLocales(),r=String(t||"en").trim().toLowerCase().replace("_","-").split("-")[0];return e.includes(r)?r:e[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||La).replace(/\/+$/,"")}_localeCacheKey(t){return`${this._localeBaseUrl()}|${t}`}_localeData(){return Lt.get(this._localeCacheKey(this._lang))||(this._loadedLang?Lt.get(this._localeCacheKey(this._loadedLang)):null)||Lt.get(this._localeCacheKey("en"))||null}_ensureLocale(t,e=!1){let r=this._localeCacheKey(t);if(Lt.has(r)){this._loadedLang=t,this._localeError=null,this._failedLocaleKeys.delete(r);return}if(!e&&this._failedLocaleKeys.has(r))return;this._failedLocaleKeys.delete(r);let s=De.get(r);if(!s){let o=this._localeBaseUrl(),n=async l=>{let c=`${o}/${encodeURIComponent(l)}.json${Ta}`,h=await fetch(c);if(!h.ok)throw new Error(`HTTP ${h.status} (${l}.json)`);return await h.json()};s=(async()=>{try{let l=await n(t);return Lt.set(r,l),l}catch(l){if(t!=="en"){let c=await n("en");return Lt.set(this._localeCacheKey("en"),c),c}throw l}finally{De.delete(r)}})(),De.set(r,s)}s.then(()=>{this._localeError=null,this._failedLocaleKeys.delete(r),this._lang===t&&(this._loadedLang=Lt.has(r)?t:"en"),this.requestUpdate()}).catch(o=>{this._failedLocaleKeys.add(r),this._localeError=B(o),this.requestUpdate()})}_needsConfigHydration(t){let e=Array.isArray(t.tent_contexts)&&t.tent_contexts.length>0,r=Array.isArray(t.phases)&&t.phases.length>0;return!e&&!r}_applyEffectiveConfig(t){if(this._config=t,!this._langManual&&t.language&&(this._lang=this._normalizeLang(t.language)),t.initial_tab&&ei.includes(t.initial_tab)&&t.initial_tab===this._rawConfig.initial_tab&&(!this._restoredTabFromSession||t.initial_tab!=="diagnostics")&&(this._tab=t.initial_tab),typeof t.growbox=="string"&&t.growbox.trim()){let r=Ne(t.growbox),o=this._tentContexts().findIndex(n=>n.entry_id===t.growbox||Ne(n.name||"")===r);o>=0&&(this._selectedTentIdx=o)}let e=this._activeTent();if(!this._geneticsManual){let r=e?.genetics||t.active_genetics;r&&(this._genetics=r==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrated)return;let t=++this._hydrateSeq;this._hydrating=!0;try{let e={type:"kraut_control/field_guide_config"},r=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof r=="string"&&r.trim()&&(e.language=r.trim()),this._rawConfig.growbox&&(e.growbox=this._rawConfig.growbox);let s=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;if(this._hydrated=!0,s&&typeof s=="object"){let o={...s,...this._rawConfig,phases:this._rawConfig.phases??s.phases,substrates:this._rawConfig.substrates??s.substrates,tent_contexts:this._rawConfig.tent_contexts??s.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??s.setup_advisor,active_entries:this._rawConfig.active_entries??s.active_entries,live_telemetry:this._rawConfig.live_telemetry??s.live_telemetry};this._applyEffectiveConfig(o),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{if(t!==this._hydrateSeq)return;this._hydrated=!0}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}setConfig(t){let e=String(this._rawConfig.growbox||"").trim();this._rawConfig=t||{},String(this._rawConfig.growbox||"").trim()!==e&&(this._restoredTabFromSession=!1,this._restoreSessionState()),this._hydrateSeq+=1,this._hydrating=!1,this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(t){if(!t?.states)return"";let e=[];for(let r of this._tentContexts()){let s=r.entities;if(!s)continue;let o=[s.status,s.phase,s.temp,s.rh,s.vpd,s.dp_spread,s.condensation_risk,s.dli,s.ppfd,s.drying_eq,s.room_temp,s.room_rh];for(let n of s.zones||[])o.push(n.vwc,n.ec,n.ph,n.water_temp);for(let n of s.jars||[])o.push(n.rh);for(let n of o){if(!n)continue;let l=t.states[n],c=n===s.status?String(l?.attributes?.is_lights_on??""):"";e.push(`${n}=${l?.state??""}:${c}`)}}return e.join("|")}set hass(t){if(this._hass=t,!this._hydrated&&t&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&t){let r=t.locale?.language||t.language;if(r){let s=this._normalizeLang(r);if(s!==this._lang){this._lang=s,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(t);return}}}let e=this._computeLiveSignature(t);e!==this._lastLiveSig&&(this._lastLiveSig=e,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let t=this._tentContexts();if(!t.length)return null;let e=this._selectedTentIdx>=t.length||this._selectedTentIdx<0?0:this._selectedTentIdx;return t[e]}_readLive(t){return Cr(t,this._hass)}_docsUrl(t){let r=this._localeData()?.docs_lang||this._lang,s=String(this._config.docs_base_url||Xr).replace(/\/+$/,"");return`${/^https?:\/\//i.test(s)?s:Xr}/${r}/${t}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:br}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:vr}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(t=>({name:t.name,phase:t.phase,live:this._readLive(t)}))}_allLiveZones(){let t=this._tentContexts(),e=t.length>=2,r=[];for(let s of t){let o=this._readLive(s);for(let n of o?.zones||[])r.push({...n,label:e&&s.name?`${s.name} \xB7 ${n.name}`:n.name})}return r}_hasReadableLiveValues(t){let e=t?this._readLive(t):null,r=this._config.live_telemetry||{};return[e?.temp??r.air_temp_c,e?.rh??r.rh_pct,e?.ppfd??r.ppfd,e?.roomTemp??r.room_temp_c,e?.roomRh??r.room_rh_pct].some(o=>typeof o=="number"&&Number.isFinite(o))}_hasAiTask(){return this._tentContexts().some(t=>!!(t.ai_task_entity&&t.entities?.status))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){let t=["diagnostics"];return this._hasAiTask()&&t.push("ai_check"),t.push("calculators","targets"),this._hasSetupAdvisor()&&t.push("setup"),t.push("chapters"),t}_activeSymptom(t){let e=Array.isArray(t.triage_zones)?t.triage_zones:[],r=e.find(o=>o.id===this._zoneId)||e[0];if(!r)return null;let s=Array.isArray(r.symptoms)?r.symptoms:[];return s.find(o=>o.id===this._symptomId)||s[0]||null}_askAiAboutSymptom(t){let e=this._activeTent(),r=this._localeData();!e||!r||(this._aiState(e).focus=Pe(t,r.ui),this._tab="ai_check",this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let s=this.shadowRoot?.getElementById("in-ai-focus");s&&typeof s.focus=="function"&&s.focus()}))}_syncLiveIntoCalculators(){let t=this._activeTent(),e=t?this._readLive(t):null,r=this._config.live_telemetry||{},s=(l,c,h,d)=>{let u=Math.round(l/d)*d;return Math.min(h,Math.max(c,Number(u.toFixed(2))))},o=!1,n=(l,c,h,d,u,g)=>{if(typeof c!="number"||!Number.isFinite(c))return;let f=s(c,h,d,u);l!==f&&(g(f),o=!0)};return n(this._airTemp,e?.temp??r.air_temp_c,14,34,.5,l=>{this._airTemp=l}),n(this._rh,e?.rh??r.rh_pct,30,85,1,l=>{this._rh=l}),n(this._leafOffset,e?.leafOffset??r.leaf_offset_c,-3,1,.5,l=>{this._leafOffset=l}),n(this._ppfd,e?.ppfd??r.ppfd,100,1400,10,l=>{this._ppfd=l}),n(this._hours,e?.hoursOn??r.hours_on,6,24,1,l=>{this._hours=l}),n(this._roomTemp,e?.roomTemp??r.room_temp_c,12,30,.5,l=>{this._roomTemp=l}),n(this._roomRh,e?.roomRh??r.room_rh_pct,25,85,1,l=>{this._roomRh=l}),o}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(t,e){switch(t){case"ppfd":this._ppfd=e;break;case"targetDli":this._targetDli=e;break;case"hours":this._hours=e;break;case"airTemp":this._airTemp=e;break;case"rh":this._rh=e;break;case"leafOffset":this._leafOffset=e;break;case"nightTemp":this._nightTemp=e;break;case"roomTemp":this._roomTemp=e;break;case"roomRh":this._roomRh=e;break;case"ecVal":this._ecVal=e;break;case"tapEc":this._tapEc=e;break;case"baseEc":this._baseEc=e;break;case"mixLiters":this._mixLiters=e;break}this._calcDirty=!0,this._persistSessionState()}async _runAiCheck(){let t=this._activeTent();if(!t||!t.entities?.status||!this._hass)return;let e=this._aiState(t);if(e.busy)return;let r=[...e.photos],s=new Set(r.map(o=>o.id));e.busy=!0,e.error=null,this._aiRev+=1;try{let o=[];for(let c of r){let h=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:c.base64});h?.media_content_id&&o.push({media_content_id:h.media_content_id,media_content_type:h.media_content_type||c.mimeType})}let n={};if(e.focus.trim()&&(n.focus=e.focus.trim()),e.selectedSections!==null){let c=this._availableAiSections(t),h=new Set(e.selectedSections),d=c.filter(u=>h.has(u));n.include_sections=d,n.include_statistics=d.includes("statistics"),c.includes("camera")&&(n.include_camera=d.includes("camera"))}o.length>0&&(n.attachments=o);let l=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:t.entities.status},service_data:n,return_response:!0});e.result=l?.response||l||null,e.photos=e.photos.filter(c=>!s.has(c.id))}catch(o){e.error=B(o)}finally{e.busy=!1,this._persistSessionState(),this._aiRev+=1}}_onTabKeydown(t){let r=t.currentTarget?.getAttribute("data-tab");if(!r)return;let s=this._tabKeys(),o=s.indexOf(r);if(o<0)return;let n=-1;if(t.key==="ArrowRight"?n=(o+1)%s.length:t.key==="ArrowLeft"?n=(o-1+s.length)%s.length:t.key==="Home"?n=0:t.key==="End"&&(n=s.length-1),n<0)return;t.preventDefault();let l=s[n];this._tab=l,this._persistSessionState(),this.updateComplete.then(()=>{let c=this.shadowRoot?.getElementById(`tab-${l}`);c instanceof HTMLElement&&c.focus()})}_onTentSelectChange(t){let e=t.target;if(!e)return;let r=Number(e.value);if(!Number.isInteger(r)||r<0)return;this._selectedTentIdx=r,this._calcDirty=!1;let s=this._activeTent();!this._geneticsManual&&s?.genetics&&(this._genetics=s.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}willUpdate(){let t=this._tentContexts();t.length>0&&(this._selectedTentIdx>=t.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0);let e=this._localeData();if(!e){this._ensureLocale(this._lang);return}let r=e.triage_zones||[];if(r.length>0){let s=r.find(n=>n.id===this._zoneId)||r[0];s.id!==this._zoneId&&(this._zoneId=s.id);let o=s.symptoms||[];o.length>0&&!o.some(n=>n.id===this._symptomId)&&(this._symptomId=o[0].id)}this._tab==="calculators"&&!this._calcDirty&&this._syncLiveIntoCalculators()}render(){this._liveTick,this._aiRev;let t=this._localeData();if(!t)return this._localeError?p`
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
        `:p`<ha-card><div class="hint">Loading Kraut Field Guide…</div></ha-card>`;let e=this._lang,r=t.ui,s=this._tabKeys(),o=s.includes(this._tab)?this._tab:"diagnostics",n=this._activeTent(),l=this._readLive(n),c=m;if(o==="diagnostics"){let d=!!(n?.ai_task_entity&&n.entities?.status);c=Zr({loc:t,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:g=>this._docsUrl(g),activeCtx:n,live:l,canAskAi:d,callbacks:{onSelectZone:(g,f)=>{this._zoneId=g,this._symptomId=f,this._persistSessionState()},onSelectSymptom:g=>{this._symptomId=g,this._persistSessionState()},onAskAiAboutSymptom:g=>{this._askAiAboutSymptom(g)}}}).template}else o==="ai_check"?c=Ir({loc:t,activeCtx:n,aiState:n?this._aiState(n):null,activeSymptom:this._activeSymptom(t),callbacks:{onAiFocusInput:d=>{let u=this._activeTent();u&&(this._aiState(u).focus=d,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:d=>{let u=this._activeTent();u&&(this._aiState(u).focus=d,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let g=this.shadowRoot?.getElementById("in-ai-focus");g&&typeof g.focus=="function"&&g.focus()}))},onToggleAiSection:d=>{let u=this._activeTent();u&&this._toggleAiSection(u,d)},onAddAiPhotos:d=>{let u=this._activeTent();u&&this._addAiPhotos(u,d)},onRemoveAiPhoto:d=>{let u=this._activeTent();u&&this._removeAiPhoto(u,d)},onRunAiCheck:()=>{this._runAiCheck()}}}):o==="calculators"?c=Or({loc:t,calcKind:this._calcKind,inputs:this._calcInputs(),activeCtx:n,hasLive:this._hasReadableLiveValues(n),calcDirty:this._calcDirty,live:l,callbacks:{onSelectCalcKind:d=>{this._calcKind=d,this._persistSessionState()},onSliderInput:(d,u)=>this._setCalcSliderValue(d,u),onSelectDliMode:d=>{this._dliMode=d,this._persistSessionState()},onSelectHoursPreset:d=>{this._hours=d,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}}):o==="targets"?c=Jr({loc:t,lang:e,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:n,live:l,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:d=>{this._phaseChartMetric=d,this._persistSessionState()},onSelectGenetics:d=>{this._genetics=d,this._geneticsManual=!0,this._persistSessionState()}}}):o==="setup"?c=Qr({loc:t,lang:e,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||Ma,docsUrl:d=>this._docsUrl(d),callbacks:{onScrollToRecommendation:d=>{this.shadowRoot?.getElementById(d)?.scrollIntoView?.({behavior:"smooth",block:"center"})}}}):c=Wr({loc:t,handbookMode:this._handbookMode,search:this._search,glossaryCategoryIdx:this._glossaryCategoryIdx,docsUrl:d=>this._docsUrl(d),callbacks:{onSelectHandbookMode:d=>{this._handbookMode=d,this._persistSessionState()},onSearchInput:d=>{this._search=d,this._persistSessionState()},onSelectGlossaryCategory:d=>{this._glossaryCategoryIdx=d,this._persistSessionState()}}});let h=this._tentContexts();return p`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${r.title}</div>
            <div class="subtitle">${r.subtitle}</div>
          </div>
          <div class="header-controls">
            ${h.length>=2?p`
                  <select
                    id="sel-tent"
                    class="tent-select kc-select"
                    aria-label=${r.tent_selector_label}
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
                `:m}
            <div
              class="lang-switch"
              role="group"
              aria-label=${r.lang_selector_label||"Language"}
            >
              ${this._availableLocales().map(d=>p`
                  <button
                    type="button"
                    class="lang-btn ${e===d?"active":""}"
                    aria-pressed=${e===d?"true":"false"}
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
          ${s.map(d=>{let u=o===d;return p`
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
                ${r.tabs[d]}
              </button>
            `})}
        </div>
        <div
          id=${`panel-${o}`}
          role="tabpanel"
          aria-labelledby=${`tab-${o}`}
        >
          ${c}
        </div>
        <div class="card-footer">
          <span>${r.footer_prefix}</span>
          <a
            class="footer-link"
            href="https://github.com/sponsors/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${r.footer_sponsors}</a
          >
          <span>·</span>
          <a
            class="footer-link"
            href="https://ko-fi.com/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${r.footer_kofi}</a
          >
        </div>
      </ha-card>
    `}};q("kraut-control-field-guide-card",ze);rt({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var He=class extends U{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[it,K`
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
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||r,n=this._data?.status_entity_id||"",l=o&&s?s[o]?.state??"":"",c=n&&s?String(s[n]?.attributes?.phase??""):"";return`${t}|${e}|${r}|${l}|${c}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let r={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let s=await this._hass.callWS(r);if(e!==this._fetchSeq)return;this._data=s,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(r){if(e!==this._fetchSeq)return;this._error=B(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return p`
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
      `;let t=this._data,e=this._config.show_header!==!1,r=Array.isArray(t.deviations)?t.deviations:[],s=Array.isArray(t.tips)?t.tips:[],o=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return p`
      <ha-card>
        ${e?p`
              <div class="pt-header">
                <div class="pt-heading">📖 ${t.heading}</div>
                ${t.growbox?p`<span class="pt-tent-badge">${t.growbox}</span>`:m}
              </div>
            `:m}

        <div class="pt-summary">
          <strong>${t.phase_title}</strong>
          ${t.targets_summary?p` · ${t.targets_label}:
                <span class="pt-targets">${t.targets_summary}</span>`:m}
        </div>

        ${r.length>0?p`
              <div class="pt-deviations">
                <em>${t.deviates_label}:</em>
                ${r.map((n,l)=>p`
                    ${l>0?" \xB7 ":" "}
                    ${n.label} <code>${n.configured}</code>
                    (${t.rec_short} <code>${n.recommended}</code>,
                    ${n.source})
                  `)}
              </div>
            `:m}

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
            `:m}
      </ha-card>
    `}};q("kraut-control-phase-tip-card",He);rt({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});var H=1440,Tt=4,Yt=592,lt=7,ut=26,ri=18;function Qt(a,i){if(!Number.isFinite(i)||i<=0)return[];let t=(a%H+H)%H;if(i>=H)return[{startMin:0,endMin:H}];let e=t+i;return e<=H?[{startMin:t,endMin:e}]:[{startMin:t,endMin:H},{startMin:0,endMin:e-H}]}function Aa(a,i){let t=(a%H+H)%H,e=(i%H+H)%H,r=t===e?H:(e-t+H)%H;return Qt(t,r)}function Ra(a){let i=a.mode??"normal",t=a.quiet_hours_enabled?Aa(a.quiet_hours_start_minutes??1320,a.quiet_hours_end_minutes??420):[];if(i==="continuous_dark")return{litSegments:[],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};if(i==="continuous_light")return{litSegments:[{startMin:0,endMin:H}],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};let e=a.lights_on_minutes??360,s=Math.max(0,Math.min(24,a.hours_on??18))*60,o=Qt(e,s),n=Math.min(s/2,Math.max(0,a.sunrise_ramp_minutes??0)),l=Math.min(s/2,Math.max(0,a.sunset_ramp_minutes??0)),c=Math.min(s,Math.max(0,a.pre_dark_purge_minutes??0)),h=a.is_dimmable&&n>0?Qt(e,n):[],d=a.is_dimmable&&l>0?Qt(e+s-l,l):[],u=c>0?Qt(e+s-c,c):[];return{litSegments:o,sunriseSegments:h,sunsetSegments:d,purgeSegments:u,quietSegments:t}}function Ea(a){let i=Math.max(0,Math.round(a)),t=Math.floor(i/60),e=i%60;return t<=0?`${e} min`:e===0?`${t} h`:`${t} h ${e} min`}function Pa(a,i,t){let e=a.server_local_minutes??0,r=typeof t=="number"&&Number.isFinite(t)?t:a.server_now_utc?Date.parse(a.server_now_utc):Number.NaN;if(!Number.isFinite(r))return(e%H+H)%H;let s=Math.max(0,(i-r)/6e4);return((e+s)%H+H)%H}function Ia(a,i){if(a.mode!=="normal")return null;if(a.next_transition_utc){let t=Date.parse(a.next_transition_utc);if(Number.isFinite(t))return Math.max(0,(t-i)/6e4)}return a.minutes_until_transition??null}function ct(a){let i=Math.max(0,Math.min(H,a));return Tt+i/H*Yt}function At(a){let i=(Math.floor(a)%H+H)%H,t=String(Math.floor(i/60)).padStart(2,"0"),e=String(i%60).padStart(2,"0");return`${t}:${e}`}function Fa(a,i){let t=e=>Number.isInteger(e)?String(e):String(Number(e.toFixed(1)));return`${t(a)}/${t(i)}`}function ja(a){let i=t=>{if(t.length===0)return"";let e=t[0],r=t[t.length-1];return`${At(e.startMin)}\u2013${At(r.endMin)}`};return[i(a.sunriseSegments),i(a.sunsetSegments)].filter(Boolean).join(" \xB7 ")}function Da(a){if(!a.has_grow_light)return null;let i=a.labels??{},t=typeof a.actual_light_is_on=="boolean"?a.actual_light_is_on:!!a.is_lights_on,r=[t?i.state_on??"On":i.state_off??"Off"];if(t&&a.is_dimmable&&typeof a.current_light_pct=="number"&&Number.isFinite(a.current_light_pct)&&a.current_light_pct>0&&r.push(`${Math.round(a.current_light_pct)}%`),typeof a.current_light_power_w=="number"&&Number.isFinite(a.current_light_power_w)&&(t||a.current_light_power_w>=.5)){let s=a.current_light_power_w>=10?Math.round(a.current_light_power_w).toString():a.current_light_power_w.toFixed(1);r.push(`${s} W`)}return{isOn:t,text:r.join(" \xB7 ")}}var Oe=class extends U{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._fetchedAtMs=null;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._nowMs=Date.now()}static{this.styles=[it,K`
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
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-light-cycle-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{if(this._nowMs=Date.now(),this._data?.next_transition_utc){let t=Date.parse(this._data.next_transition_utc);Number.isFinite(t)&&this._nowMs>=t+2e3&&(this._lastFetchKey="",this._maybeRefresh())}},3e4))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||"",n=this._data?.status_entity_id||r,l=this._data?.next_transition_entity_id||"",c=this._data?.quiet_hours_entity_id||"",h=this._data?.grow_light_entity_id||"",d=this._data?.light_power_sensor_entity_id||"",u=o&&s?s[o]?.state??"":"",g=n&&s?s[n]?.state??"":"",f=n&&s?String(s[n]?.attributes?.is_lights_on??""):"",b=l&&s?s[l]?.state??"":"",v=c&&s?s[c]?.state??"":"",L=h&&s?s[h]?.state??"":"",I=d&&s?s[d]?.state:void 0,T=I!==void 0?Number(I):NaN,x=Number.isFinite(T)?String(Math.round(T*2)/2):I??"";return`${t}|${e}|${r}|${u}|${g}|${f}|${b}|${v}|${L}|${x}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let r={type:"kraut_control/light_cycle",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let s=await this._hass.callWS(r);if(e!==this._fetchSeq)return;this._data=s;let o=Date.now();this._fetchedAtMs=o,this._nowMs=o,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(r){if(e!==this._fetchSeq)return;this._error=B(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_renderTimelineSvg(t,e,r){let s=`lc-clip-${t.entry_id||"default"}`,o=ct(r),n=Math.max(0,Math.min(100,r/H*100)),l=At(r),c=n<8?"is-start":n>92?"is-end":"",h=this._lbl("ramp_label","Sunrise/Sunset ramp");return p`
      <div class="lc-timeline">
        <div class="lc-now-track" aria-hidden="true">
          <span
            class="lc-now-lbl ${c}"
            style="left:${n.toFixed(2)}%"
          >
            ${l}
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
                  x="${Tt}"
                  y="${lt}"
                  width="${Yt}"
                  height="${ut}"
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
                x="${Tt}"
                y="${lt}"
                width="${Yt}"
                height="${ut}"
                fill="#263159"
              ></rect>

              <!-- Lit segments (supports overnight wrap) -->
              ${e.litSegments.map(d=>{let u=ct(d.startMin),g=Math.max(1,ct(d.endMin)-u);return Q`<rect x="${u}" y="${lt}" width="${g}" height="${ut}" fill="url(#lc-lit-grad)"></rect>`})}

              <!-- Sunrise ramp overlay (enforces visual minimum width for 15-20 min ramps, W-08) -->
              ${e.sunriseSegments.map(d=>{let u=ct(d.startMin),g=ct(d.endMin)-u,f=Tt+Yt-u,b=Math.min(f,Math.max(ri,g)),v=`${At(d.startMin)}\u2013${At(d.endMin)}`;return Q`<rect x="${u}" y="${lt}" width="${b}" height="${ut}" fill="url(#lc-sunrise-grad)"><title>${h}: ${v}</title></rect>`})}

              <!-- Sunset ramp overlay -->
              ${e.sunsetSegments.map(d=>{let u=ct(d.endMin),g=u-ct(d.startMin),f=u-Tt,b=Math.min(f,Math.max(ri,g)),v=Math.max(Tt,u-b),L=`${At(d.startMin)}\u2013${At(d.endMin)}`;return Q`<rect x="${v}" y="${lt}" width="${b}" height="${ut}" fill="url(#lc-sunset-grad)"><title>${h}: ${L}</title></rect>`})}

              <!-- Pre-Dark Purge band (top ribbon before lights-off) -->
              ${e.purgeSegments.map(d=>{let u=ct(d.startMin),g=Math.max(4,ct(d.endMin)-u);return Q`<rect x="${u}" y="${lt}" width="${g}" height="6" fill="#00acc1" fill-opacity="0.95"></rect>`})}

              <!-- Quiet hours overlay (bottom ribbon) -->
              ${e.quietSegments.map(d=>{let u=ct(d.startMin),g=Math.max(3,ct(d.endMin)-u);return Q`<rect x="${u}" y="${lt+ut-5}" width="${g}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`})}
            </g>

            <!-- Subtle outer border -->
            <rect
              x="${Tt}"
              y="${lt}"
              width="${Yt}"
              height="${ut}"
              rx="7"
              ry="7"
              fill="none"
              stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
              stroke-width="1"
            ></rect>

            <!-- Hour grid ticks -->
            ${[0,360,720,1080,1440].map(d=>{let u=ct(d);return Q`
                <line x1="${u}" y1="${lt+ut}" x2="${u}" y2="${lt+ut+5}" stroke="var(--divider-color, rgba(127, 127, 127, 0.55))" stroke-width="1"></line>
              `})}

            <!-- Live wall-clock marker -->
            <line
              x1="${o}"
              y1="${lt-3}"
              x2="${o}"
              y2="${lt+ut+4}"
              stroke="var(--primary-text-color, #111)"
              stroke-width="2"
            ></line>
            <circle
              cx="${o}"
              cy="${lt-3}"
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
      `;let t=this._data,e=this._config.show_header!==!1,r=t.mode??"normal",s=Ra(t),o=Pa(t,this._nowMs,this._fetchedAtMs),n=Fa(t.hours_on??0,t.hours_off??24),l=Ia(t,this._nowMs),c,h=m;if(r==="continuous_dark")c=`\u{1F319} ${this._lbl("continuous_dark","Continuous dark (0/24) \u2014 no scheduled switch")}`;else if(r==="continuous_light")c=`\u2600\uFE0F ${this._lbl("continuous_light","Continuous light (24/0) \u2014 no scheduled switch")}`;else{let L=!!t.is_lights_on,I=L?`\u2600\uFE0F ${this._lbl("day_period","Day period")}`:t.dark_period_light_leak_guard?`\u{1F6E1}\uFE0F ${this._lbl("dark_period_protected","Dark period protected")}`:`\u{1F319} ${this._lbl("dark_period","Dark period")}`,T=L&&t.is_dimmable&&typeof t.current_light_pct=="number"&&t.current_light_pct>0?` \xB7 ${Math.round(t.current_light_pct)}%`:"";c=`${I} (${n})${T}`;let x=t.next_transition_local||(t.next_transition_action==="off"?t.lights_off_time:t.lights_on_time)||"";if(x){let A=(t.next_transition_action==="off"?this._lbl("lights_off_at","Lights off at {time}"):this._lbl("lights_on_at","Lights on at {time}")).replace("{time}",x),S=l!==null?this._lbl("in_duration","in {duration}").replace("{duration}",Ea(l)):"";h=p`
          <span class="lc-countdown">
            <strong>${A}</strong>${S?` (${S})`:""}
          </span>
        `}}let d=Math.round(t.sunrise_ramp_minutes??0),u=Math.round(t.sunset_ramp_minutes??0),g=r==="normal"&&!!t.is_dimmable&&(d>0||u>0),f=d>0&&u>0&&d!==u?`${d} / ${u} min`:`${d>0?d:u} min`,b=r==="normal"&&(t.pre_dark_purge_minutes??0)>0,v=Da(t);return p`
      <ha-card>
        ${e?p`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading","24h Light Cycle")}
                </div>
                ${t.growbox?p`<span class="lc-tent-badge">${t.growbox}</span>`:m}
              </div>
            `:m}

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${r==="continuous_light"||t.is_lights_on?"is-day":"is-dark"}"
          >
            ${c}
          </span>
          ${h}
        </div>

        ${this._renderTimelineSvg(t,s,o)}

        <div class="lc-badges">
          ${v?p`
                <span
                  class="lc-chip is-lamp ${v.isOn?"is-on":""}"
                >
                  <ha-icon
                    icon="${v.isOn?"mdi:lightbulb-on-outline":"mdi:lightbulb-outline"}"
                  ></ha-icon>
                  ${this._lbl("lamp_label","Lamp")}: ${v.text}
                </span>
              `:m}
          ${r==="normal"&&t.lights_on_time&&t.lights_off_time?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${t.lights_on_time}–${t.lights_off_time}
                </span>
              `:m}
          ${t.dark_period_light_leak_guard?p`
                <span class="lc-chip is-guard">
                  🛡️ ${this._lbl("flowering_guard","Flowering dark guard")}
                  <kc-tooltip
                    label=${this._lbl("flowering_guard","Flowering dark guard")}
                    text=${this._lbl("flowering_guard_tooltip","Blocks light leaks, inspection lights, and camera snapshots during the flowering dark period.")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${g?p`
                <span class="lc-chip">
                  ${this._lbl("ramp_label","Sunrise/Sunset ramp")}:
                  ${f}
                  <kc-tooltip
                    label=${this._lbl("ramp_label","Sunrise/Sunset ramp")}
                    text=${[ja(s),this._lbl("ramp_tooltip","Gently ramps grow-light intensity up at lights-on and down before lights-off to reduce light stress.")].filter(Boolean).join(" \u2014 ")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${b?p`
                <span class="lc-chip ${t.in_pre_dark_purge?"is-purge":""}">
                  <span class="lc-dot" style="background:#00acc1"></span>
                  ${this._lbl("purge_label","Pre-Dark Purge")}:
                  ${Math.round(t.pre_dark_purge_minutes??0)} min
                  <kc-tooltip
                    label=${this._lbl("purge_label","Pre-Dark Purge")}
                    text=${this._lbl("purge_tooltip","Boosts exhaust shortly before lights-off to lower absolute humidity ahead of the dark-period temperature drop.")}
                  ></kc-tooltip>
                </span>
              `:m}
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
              `:m}
          ${t.inspection_light_active?p`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active","Inspection light active")}
                </span>
              `:m}
          ${t.thermal_shutoff_active?p`
                <span class="lc-chip is-danger">
                  🌡️ ${this._lbl("thermal_shutoff","Thermal shutoff (P0)")}
                </span>
              `:t.thermal_dimming_active?p`
                  <span class="lc-chip is-warn">
                    🌡️ ${this._lbl("thermal_dim","Thermal dimming")}
                  </span>
                `:m}
        </div>
      </ha-card>
    `}};q("kraut-control-light-cycle-card",Oe);rt({type:"kraut-control-light-cycle-card",name:"KrautControl 24h Light Cycle",description:"Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",preview:!0});function ii(a,i){if(!a)return null;let t=Date.parse(a);if(!Number.isFinite(t))return null;let e=Math.max(1,Math.ceil((t-i)/6e4));if(e<60)return`${e} min`;let r=Math.floor(e/60),s=e%60;if(r<24)return s>0?`${r} h ${s} min`:`${r} h`;let o=Math.floor(r/24),n=r%24;return n>0?`${o} d ${n} h`:`${o} d`}function ai(a){switch(a){case"grow_light":return"#f59e0b";case"exhaust_fan":case"circulation_fan":case"room_ventilation":return"#06b6d4";case"humidifier":case"dehumidifier":case"irrigation_valve":return"#3b82f6";case"heater":return"#f97316";case"cooler":return"#38bdf8";case"shading_cover":return"#6366f1";case"co2_valve":return"#10b981";default:return"var(--primary-color, #03a9f4)"}}function Na(a){if(a.is_unavailable)return{primary:a.actual_label,target:null,hint:null,diverging:!1};let i=!!(a.has_command&&a.target_label&&a.target_label!=="\u2014"),t=typeof a.is_converged=="boolean"?a.is_converged:!i||a.actual_label===a.target_label;return i&&!t&&a.actual_label!==a.target_label?{primary:a.actual_label,target:a.target_label,hint:a.target_hint??null,diverging:!0}:{primary:a.actual_label,target:null,hint:a.actual_is_on?a.target_hint??null:null,diverging:!1}}function za(a){let i=[],t=new Map;for(let r of a){let s=r.scope||"tent",o=t.get(s);o||(o={label:r.scope_label||s,devs:[]},t.set(s,o),i.push(s)),o.devs.push(r)}let e=i.length>1;return i.map(r=>{let s=t.get(r),o=[],n=new Map;for(let c of s.devs){let h=c.role||c.actuator_id,d=n.get(h);d||(d=[],n.set(h,d),o.push(h)),d.push(c)}let l=o.map(c=>{let h=n.get(c);if(h.length===1)return{kind:"single",device:h[0]};let d=h[0],u=!!d.reason_label&&h.every(f=>f.reason_label===d.reason_label),g=!!d.priority&&h.every(f=>f.priority===d.priority);return{kind:"group",role:c,roleLabel:d.role_label||c,icon:d.icon,devices:h,sharedReason:u?d.reason_label:null,sharedPriority:g?d.priority:null}});return{scope:r,scopeLabel:s.label,showHeading:e,items:l}})}function si(a){switch(a){case"P0":return"prio-p0";case"P1":return"prio-p1";case"P2":return"prio-p2";case"P3":return"prio-p3";case"P4":return"prio-p4";default:return"prio-none"}}var oi=2500,Ha=3e4;function Oa(a){if(a===void 0)return"";let i=Number(a);return Number.isFinite(i)?String(Math.round(i*2)/2):a}function ni(a){a?.unref?.()}var Ke=class extends U{constructor(){super();this._hass=null;this._lastCoreWatchKey="";this._lastPowerWatchKey="";this._lastPowerRefreshMs=0;this._powerDebounceTimer=null;this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._actionError=null,this._openMenuId=null,this._openMenuMode="pause",this._busyIds=new Set,this._resumingAll=!1,this._nowMs=Date.now()}static{this.styles=[it,xt,K`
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
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_actionError:{state:!0},_openMenuId:{state:!0},_openMenuMode:{state:!0},_busyIds:{state:!0},_resumingAll:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-actuators-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._nowMs=Date.now(),this._hass&&!this._loading&&Date.now()>=this._retryAfterMs&&(typeof document>"u"||!document.hidden)&&this._maybeRefresh(!0)},Ha),ni(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null),this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null)}setConfig(t){this._config=t||{},this._lastCoreWatchKey="",this._lastPowerWatchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){let t=this._data?.devices?.length??3;return Math.max(3,Math.min(8,1+Math.ceil(t*.7)))}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeCoreWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",s=this._config.scope||"all",o=this._hass?.states,n=this._data?.status_entity_id||r,l=this._data?.lung_room_status_entity_id||"",c=[t,e,r,s];if(n&&o&&o[n]){let h=o[n];c.push(h?.state??"",String(h?.last_updated??""),String(h?.attributes?.reason_key??""),String(h?.attributes?.excluded_actuators_count??""),String(h?.attributes?.manual_override_active??""))}if(l&&o&&o[l]){let h=o[l];c.push(h?.state??"",String(h?.last_updated??""))}if(this._data?.devices&&o)for(let h of this._data.devices){let d=o[h.actuator_id];if(d&&c.push(`${h.actuator_id}=${d.state}:${String(d.attributes?.percentage??d.attributes?.brightness??"")}:${String(d.attributes?.hvac_action??"")}:${String(d.attributes?.temperature??"")}`),h.extract_entity_id){let u=o[h.extract_entity_id];u&&c.push(`${h.extract_entity_id}=${u.state}:${String(u.attributes?.percentage??"")}`)}}return c.join("|")}_computePowerWatchKey(){let t=this._hass?.states;if(!this._data?.devices||!t)return"";let e=[],r=new Set;for(let s of this._data.devices){let o=s.power_sensor_entity_id;if(!o||r.has(o))continue;r.add(o);let n=t[o];n&&e.push(`${o}=${Oa(n.state)}`)}return e.join("|")}async _maybeRefresh(t=!1){if(!this._hass||typeof this._hass.callWS!="function")return;let e=this._computeCoreWatchKey(),r=this._computePowerWatchKey(),s=e!==this._lastCoreWatchKey,o=r!==this._lastPowerWatchKey;if(!t&&!s&&!o&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;if(!t&&!s&&o&&this._data!==null){let l=Date.now(),c=l-this._lastPowerRefreshMs;if(c<oi){this._powerDebounceTimer===null&&(this._powerDebounceTimer=setTimeout(()=>{this._powerDebounceTimer=null,this._lastPowerRefreshMs=Date.now(),this._maybeRefresh(!0)},oi-c),ni(this._powerDebounceTimer));return}this._lastPowerRefreshMs=l}this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null),this._lastCoreWatchKey=e,this._lastPowerWatchKey=r;let n=++this._fetchSeq;this._loading=!0,this._error=null;try{let l={type:"kraut_control/actuator_overview",language:this._resolvedLang()};this._config.growbox&&(l.growbox=this._config.growbox),this._config.entity&&(l.entity_id=this._config.entity),this._config.scope&&(l.scope=this._config.scope);let c=await this._hass.callWS(l);if(n!==this._fetchSeq)return;this._data=c,this._nowMs=Date.now(),this._retryAfterMs=0,this._lastCoreWatchKey=this._computeCoreWatchKey(),this._lastPowerWatchKey=this._computePowerWatchKey()}catch(l){if(n!==this._fetchSeq)return;this._error=B(l),this._retryAfterMs=Date.now()+15e3}finally{n===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_openMoreInfo(t){this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}async _callExclusionService(t,e){this._hass&&(typeof this._hass.callService=="function"?await this._hass.callService("kraut_control","set_actuator_exclusion",e,{entity_id:t}):await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"set_actuator_exclusion",service_data:e,target:{entity_id:t}}))}async _setExclusion(t,e,r,s=!1){let o=this._data?.status_entity_id||this._config.entity;if(!this._hass||!o||this._busyIds.has(t))return;let n=new Set(this._busyIds);n.add(t),this._busyIds=n,this._actionError=null,this._openMenuId=null;let l={actuator_entity_id:t,excluded:e};e&&typeof r=="number"&&(l.duration_minutes=r,s&&(l.extend=!0));try{await this._callExclusionService(o,l),e&&s&&ot(this._lbl("extended_toast","Pause extended."),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(c){this._actionError=B(c)}finally{let c=new Set(this._busyIds);c.delete(t),this._busyIds=c}}async _resumeAllInScope(){let t=this._data?.status_entity_id||this._config.entity,e=this._data?.devices??[];if(!this._hass||!t||this._resumingAll)return;let r=e.filter(n=>n.excluded||n.control_state==="manual_hold").map(n=>n.actuator_id);if(r.length===0)return;this._resumingAll=!0,this._actionError=null,this._openMenuId=null;let s=new Set(this._busyIds);for(let n of r)s.add(n);this._busyIds=s;let o=0;try{for(let n of r)await this._callExclusionService(t,{actuator_entity_id:n,excluded:!1}),o+=1;o>0&&ot(this._lbl("resumed_all_toast","Resumed {count} paused device(s).").replace("{count}",String(o)),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(n){this._actionError=B(n),o>0&&await this._maybeRefresh(!0)}finally{let n=new Set(this._busyIds);for(let l of r)n.delete(l);this._busyIds=n,this._resumingAll=!1}}_toggleMenu(t,e){if(this._openMenuId===t&&this._openMenuMode===e){this._openMenuId=null;return}this._openMenuId=t,this._openMenuMode=e}_renderDurationMenu(t,e){let r=this._openMenuMode==="extend";return p`
      <div class="ac-menu" data-menu-mode="${this._openMenuMode}">
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,30,r)}
        >
          ${r?this._lbl("opt_plus_30m","+30 min"):this._lbl("opt_30m","30 min")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,120,r)}
        >
          ${r?this._lbl("opt_plus_2h","+2 h"):this._lbl("opt_2h","2 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,1440,r)}
        >
          ${r?this._lbl("opt_plus_24h","+24 h"):this._lbl("opt_24h","24 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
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
    `}_renderDeviceRow(t,e){let r=!!e?.isSubrow,s=t.excluded,o=t.control_state==="manual_hold",n=t.control_state==="unavailable"||t.control_state==="mode_conflict",l=s||o,c=["ac-row"];r&&c.push("is-subrow"),s?c.push("is-excluded"):o?c.push("is-hold"):n&&c.push("is-fault");let h=this._busyIds.has(t.actuator_id)||this._resumingAll,d=this._openMenuId===t.actuator_id,u=d&&this._openMenuMode==="pause",g=d&&this._openMenuMode==="extend",f=["ac-icon"];n?f.push("is-fault"):l?f.push("is-paused"):t.actual_is_on||f.push("is-off");let b=["ac-dot"];n?b.push("is-fault"):l?b.push("is-paused"):t.actual_is_on&&(b.push("is-on"),t.control_state==="active"&&b.push("is-pulse"));let v=m;if(s){let F=ii(t.excluded_until,this._nowMs),C=F?this._lbl("paused_remaining","Paused \xB7 {duration}").replace("{duration}",F):this._lbl("paused_indefinite","Paused \xB7 Manual");v=p`<span class="ac-ctrl-pill">⏸ ${C}</span>`}else if(o){let F=ii(t.manual_hold_until,this._nowMs),C=F?this._lbl("hold_remaining","Hold \xB7 {duration}").replace("{duration}",F):t.control_state_label;v=p`<span class="ac-ctrl-pill">✋ ${C}</span>`}let L=Na(t),I=typeof t.power_w=="number",T=!e?.hideSharedReason||l||n,x=!!(t.priority&&(!e?.hideSharedPrio||n)),k=this._lbl("pause_btn","Pause"),A=this._lbl("resume_btn","Resume"),S=this._lbl("extend_btn","Extend pause");return p`
      <div
        class="${c.join(" ")}"
        data-actuator-id="${t.actuator_id}"
        style="--ac-icon-color: ${ai(t.role)};"
      >
        <button
          type="button"
          class="ac-ident"
          @click=${()=>this._openMoreInfo(t.actuator_id)}
          title="${t.actuator_id}"
        >
          ${r?m:p`<ha-icon
                class="${f.join(" ")}"
                icon="${t.icon}"
              ></ha-icon>`}
          <div class="ac-ident-text">
            <div class="ac-name">${t.name}</div>
            ${r?m:p`<div class="ac-sub">${t.role_label}</div>`}
          </div>
        </button>

        <div class="ac-meta">
          <div class="ac-status-cell">
            <span class="${b.join(" ")}" aria-hidden="true"></span>
            <span class="ac-val-actual">${L.primary}</span>
            ${L.diverging&&L.target?p`
                  <span class="ac-arrow" aria-hidden="true">→</span>
                  <span class="ac-val-target">${L.target}</span>
                `:m}
            ${L.hint?p`<span class="ac-val-hint">${L.hint}</span>`:m}
          </div>

          <div class="ac-power-cell ${I?"":"is-empty"}">
            ${I?`${t.power_w} W`:"\u2014"}
          </div>

          <div class="ac-reason-cell">
            ${v}
            ${T?p`<span>${t.reason_label}</span>`:m}
          </div>

          <div class="ac-prio-cell">
            ${x?p`
                  <span class="ac-prio ${si(t.priority)}">
                    ${t.priority}
                  </span>
                `:m}
          </div>
        </div>

        <div class="ac-actions">
          ${l?p`
                <button
                  type="button"
                  class="ac-icon-btn ac-extend-btn"
                  ?disabled=${h}
                  aria-label="${S}"
                  title="${S}"
                  aria-expanded=${g?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"extend")}
                >
                  <ha-icon icon="mdi:plus"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${h}
                  aria-label="${A}"
                  title="${A}"
                  @click=${()=>this._setExclusion(t.actuator_id,!1)}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                </button>
              `:p`
                <button
                  type="button"
                  class="ac-icon-btn ac-pause-btn"
                  ?disabled=${h}
                  aria-label="${k}"
                  title="${k}"
                  aria-expanded=${u?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"pause")}
                >
                  <ha-icon icon="mdi:pause"></ha-icon>
                </button>
              `}
        </div>

        ${d?this._renderDurationMenu(t,h):m}
      </div>
    `}_renderRoleGroup(t){let e=t.devices.some(n=>n.actual_is_on),r=t.devices.some(n=>n.control_state==="unavailable"||n.control_state==="mode_conflict"),s=t.devices.every(n=>n.excluded||n.control_state==="manual_hold"),o=["ac-icon"];return r?o.push("is-fault"):s?o.push("is-paused"):e||o.push("is-off"),p`
      <div class="ac-group" data-role-group="${t.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${ai(t.role)};"
        >
          <div class="ac-group-ident">
            <ha-icon
              class="${o.join(" ")}"
              icon="${t.icon}"
            ></ha-icon>
            <span class="ac-group-title">${t.roleLabel}</span>
            <span class="ac-group-count">${t.devices.length}</span>
          </div>
          ${t.sharedReason?p`<div class="ac-group-reason">${t.sharedReason}</div>`:m}
          ${t.sharedPriority?p`
                <div class="ac-group-prio">
                  <span class="ac-prio ${si(t.sharedPriority)}">
                    ${t.sharedPriority}
                  </span>
                </div>
              `:m}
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
      `;let t=this._data,e=this._config.show_header!==!1,r=Array.isArray(t.devices)?t.devices:[],s=t.excluded_count??0,o=t.manual_hold_count??0,n=s+o,l=za(r);return p`
      <ha-card>
        <div class="ac-wrap">
          ${e?p`
                <div class="ac-header">
                  <div class="ac-title">
                    ⚙️ ${this._lbl("heading","Regulated Devices")}
                  </div>
                  ${t.growbox?p`<span class="ac-badge">${t.growbox}</span>`:m}
                </div>
              `:m}

          ${n>0?p`
                <div class="ac-summary-bar">
                  ${s>0?p`
                        <span class="ac-badge is-amber">
                          ⏸
                          ${this._lbl("summary_excluded","{count} paused").replace("{count}",String(s))}
                        </span>
                      `:m}
                  ${o>0?p`
                        <span class="ac-badge is-amber">
                          ✋
                          ${this._lbl("summary_holds","{count} manual hold").replace("{count}",String(o))}
                        </span>
                      `:m}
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
              `:m}

          ${s>0?p`
                <div class="ac-safety-note">
                  🛡️
                  ${this._lbl("p0_safety_note","P0 emergency cutoffs (water leak, \u2265 43 \xB0C over-temp) remain active even while paused.")}
                </div>
              `:m}

          ${this._actionError?p`<div class="ac-error" role="alert">
                ${this._actionError}
              </div>`:m}

          ${r.length===0?p`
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

                ${l.map(c=>p`
                    <div
                      class="ac-scope-section"
                      data-scope="${c.scope}"
                    >
                      ${c.showHeading?p`<div class="ac-scope-heading">
                            ${c.scopeLabel}
                          </div>`:m}
                      <div class="ac-list">
                        ${c.items.map(h=>h.kind==="group"?this._renderRoleGroup(h):this._renderDeviceRow(h.device))}
                      </div>
                    </div>
                  `)}
              `}
        </div>
      </ha-card>
    `}};q("kraut-control-actuators-card",Ke);rt({type:"kraut-control-actuators-card",name:"KrautControl Regulated Devices",description:"Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0\u2013P4 priority, role grouping, and 1-click pause/extend controls.",preview:!0});var Ka=4,Ua=64,li=300,Ba=2e4,ci={note:"#607d8b",watering_feeding:"#039be5",training:"#8e24aa",defoliation:"#43a047",transplant:"#8d6e63",ipm:"#fb8c00",milestone:"#fbc02d"};function Ue(a,i){if(!a)return"";let t=Date.parse(a);if(!Number.isFinite(t))return a.slice(0,16).replace("T"," ");try{return new Intl.DateTimeFormat(i||"en",{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(t))}catch{return a.slice(0,16).replace("T"," ")}}function ne(a){let i=[];return typeof a.canopy_temp_c=="number"&&Number.isFinite(a.canopy_temp_c)&&i.push(`${a.canopy_temp_c.toFixed(1)} \xB0C`),typeof a.canopy_rh_pct=="number"&&Number.isFinite(a.canopy_rh_pct)&&i.push(`${Math.round(a.canopy_rh_pct)}% RH`),typeof a.leaf_vpd_kpa=="number"&&Number.isFinite(a.leaf_vpd_kpa)&&i.push(`${a.leaf_vpd_kpa.toFixed(2)} kPa`),i.join(" \xB7 ")}var Be=class extends U{constructor(){super();this._hass=null;this._loading=!1;this._fetchSeq=0;this._lastSignature="";this._retryAfterMs=0;this._objectUrls=new Map;this._mediaExpiry=new Map;this._retriedPaths=new Set;this._fetchQueue=[];this._queuedPaths=new Set;this._inFlightPaths=new Set;this._mediaGeneration=0;this._visiblePaths=new Set;this._intersectionObserver=null;this._observedElementPaths=new WeakMap;this._lightboxTrigger=null;this._onKeyDownBound=t=>{t.key==="Escape"&&this._lightbox?(t.preventDefault(),this._closeLightbox()):t.key==="ArrowLeft"&&this._lightbox?.snapshotIndex!=null?(t.preventDefault(),this._stepLightbox(-1)):t.key==="ArrowRight"&&this._lightbox?.snapshotIndex!=null&&(t.preventDefault(),this._stepLightbox(1))};this._config={},this._payload=null,this._selectedRunId=null,this._category="note",this._noteText="",this._photoMode="none",this._filter="all",this._newestFirst=!0,this._submitting=!1,this._downloading=!1,this._feedbackText="",this._feedbackKind="",this._error=null,this._mediaUrls={},this._lightbox=null}static{this.styles=[it,It,xt,dt,K`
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
  `]}static{this.properties={_config:{state:!0},_payload:{state:!0},_selectedRunId:{state:!0},_category:{state:!0},_noteText:{state:!0},_photoMode:{state:!0},_filter:{state:!0},_newestFirst:{state:!0},_submitting:{state:!0},_downloading:{state:!0},_feedbackText:{state:!0},_feedbackKind:{state:!0},_error:{state:!0},_mediaUrls:{state:!0},_lightbox:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-journal-card"}}connectedCallback(){super.connectedCallback(),typeof window<"u"&&window.addEventListener("keydown",this._onKeyDownBound),this._payload?.found&&this.updateComplete.then(()=>{this.isConnected&&this._observeOrHydrateMedia()})}updated(){this.isConnected&&this._payload?.found&&this._observeOrHydrateMedia()}disconnectedCallback(){super.disconnectedCallback(),typeof window<"u"&&window.removeEventListener("keydown",this._onKeyDownBound),this._teardownMediaLoader()}_teardownMediaLoader(){this._mediaGeneration+=1,this._fetchQueue.length=0,this._queuedPaths.clear(),this._inFlightPaths.clear(),this._retriedPaths.clear(),this._visiblePaths.clear(),this._intersectionObserver&&(this._intersectionObserver.disconnect(),this._intersectionObserver=null),this._observedElementPaths=new WeakMap,this._revokeObjectUrls()}_revokeObjectUrls(){if(this._objectUrls.size===0)return;let t={...this._mediaUrls};for(let[e,r]of this._objectUrls.entries())typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(r),t[e]===r&&delete t[e],this._mediaExpiry.delete(e);this._objectUrls.clear(),this._mediaUrls=t}setConfig(t){this._config=t||{},this._lastSignature="",this._retryAfterMs=0,this._hass&&this._loadJournal(void 0,!0)}set hass(t){if(this._hass=t,!t)return;let e=this._stateSignature(t);(e!==this._lastSignature||!this._payload&&!this._loading&&Date.now()>=this._retryAfterMs)&&(this._lastSignature=e,this._loadJournal())}get hass(){return this._hass}getCardSize(){return 6}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_stateSignature(t){let e=this._resolvedLang(),r=this._payload?.status_entity_id||this._config.entity||"",s=this._payload?.phase_entity_id||"",o=r&&t.states?.[r]?.state||"",n=s&&t.states?.[s]?.state||"";return`${e}|${this._selectedRunId||""}|${o}|${n}`}async _loadJournal(t,e=!1){if(!this._hass||typeof this._hass.callWS!="function"||!e&&this._loading&&t===void 0)return;let r=++this._fetchSeq;this._loading=!0;try{let s={type:"kraut_control/journal",language:this._resolvedLang()};this._config.growbox&&(s.growbox=this._config.growbox),this._config.entity&&(s.entity_id=this._config.entity);let o=t!==void 0?t:this._selectedRunId;o&&(s.run_id=o);let n=await this._hass.callWS(s);if(r!==this._fetchSeq)return;let l=this._payload?.selected_run?.run_id||null,c=n.selected_run?.run_id||null;l&&c&&l!==c&&this._teardownMediaLoader(),this._payload=n,this._error=null,this._retryAfterMs=0,n.found&&n.selected_run&&(this._selectedRunId=n.selected_run.run_id,!n.can_capture_snapshot_now&&this._photoMode==="capture"&&(this._photoMode="none"),!n.has_latest_snapshot&&this._photoMode==="latest"&&(this._photoMode="none"),typeof IntersectionObserver!="function"&&this._hydrateMediaUrls(n)),this._hass&&(this._lastSignature=this._stateSignature(this._hass))}catch(s){if(r!==this._fetchSeq)return;this._error=B(s),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}_isMediaFresh(t){if(!this._mediaUrls[t])return!1;let e=this._mediaExpiry.get(t);return e===void 0||Date.now()<e-Ba}_touchObjectUrl(t){let e=this._objectUrls.get(t);e!==void 0&&(this._objectUrls.delete(t),this._objectUrls.set(t,e))}_storeObjectUrl(t,e){let r=this._objectUrls.get(t);r&&(typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(r),this._objectUrls.delete(t)),this._objectUrls.set(t,e);let s={...this._mediaUrls,[t]:e},o=this._lightbox?.path??null;for(;this._objectUrls.size>Ua;){let n=null;for(let c of this._objectUrls.keys())if(c!==t&&c!==o&&!this._visiblePaths.has(c)){n=c;break}if(n===null){for(let c of this._objectUrls.keys())if(c!==t&&c!==o){n=c;break}}if(n===null)break;let l=this._objectUrls.get(n);this._objectUrls.delete(n),l&&typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(l),s[n]===l&&delete s[n],this._mediaExpiry.delete(n)}this._mediaExpiry.delete(t),this._retriedPaths.delete(t),this._mediaUrls=s}_ensureIntersectionObserver(){return typeof IntersectionObserver!="function"?null:(this._intersectionObserver||(this._intersectionObserver=new IntersectionObserver(t=>{for(let e of t){let r=e.target.getAttribute("data-media-path");r&&(e.isIntersecting?(this._visiblePaths.add(r),this._enqueueMediaFetch(r)):this._visiblePaths.delete(r))}},{root:null,rootMargin:"200px 0px"})),this._intersectionObserver)}_observeOrHydrateMedia(){if(!this.isConnected||!this._payload?.found)return;let t=this._ensureIntersectionObserver();if(!t){this._hydrateMediaUrls(this._payload);return}let e=this.shadowRoot?.querySelectorAll("[data-media-path]");if(e)for(let r of e){let s=r.getAttribute("data-media-path");if(!s)continue;let o=this._observedElementPaths.get(r);o!==s&&(o!==void 0&&t.unobserve(r),this._observedElementPaths.set(r,s),t.observe(r))}}_hydrateMediaUrls(t){let e=new Set;for(let r of t.snapshots||[])r.image_url&&e.add(r.image_url);for(let r of t.timeline||[])r.image_url&&e.add(r.image_url);for(let r of e)this._enqueueMediaFetch(r)}_enqueueMediaFetch(t,e){if(!this._hass||!this.isConnected||!t)return;let r=!!e?.priority;if(!!!e?.forceRefresh&&this._isMediaFresh(t)){this._touchObjectUrl(t);return}if(!this._inFlightPaths.has(t)){if(this._queuedPaths.has(t)){if(r){let o=this._fetchQueue.indexOf(t);o>0&&(this._fetchQueue.splice(o,1),this._fetchQueue.unshift(t))}return}this._queuedPaths.add(t),r?this._fetchQueue.unshift(t):this._fetchQueue.push(t),this._drainFetchQueue()}}_drainFetchQueue(){if(!(!this._hass||!this.isConnected))for(;this._inFlightPaths.size<Ka&&this._fetchQueue.length>0;){let t=this._fetchQueue.shift();if(this._queuedPaths.delete(t),this._inFlightPaths.has(t))continue;this._inFlightPaths.add(t);let e=this._mediaGeneration;this._fetchMediaPath(t,e).finally(()=>{this._inFlightPaths.delete(t),e===this._mediaGeneration&&this.isConnected&&this._drainFetchQueue()})}}async _fetchMediaPath(t,e){if(!this._hass||e!==this._mediaGeneration||!this.isConnected)return null;try{if(typeof this._hass.fetchWithAuth=="function"){let r=await this._hass.fetchWithAuth(t);if(!r.ok||e!==this._mediaGeneration||!this.isConnected||typeof URL>"u"||typeof URL.createObjectURL!="function")return null;let s=await r.blob();if(e!==this._mediaGeneration||!this.isConnected)return null;let o=URL.createObjectURL(s);return e!==this._mediaGeneration||!this.isConnected?(typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(o),null):(this._storeObjectUrl(t,o),o)}if(typeof this._hass.callWS=="function"){let r=await this._hass.callWS({type:"auth/sign_path",path:t,expires:li});if(e===this._mediaGeneration&&this.isConnected&&r&&typeof r.path=="string"&&r.path)return this._mediaExpiry.set(t,Date.now()+li*1e3),this._retriedPaths.delete(t),this._mediaUrls={...this._mediaUrls,[t]:r.path},r.path}return null}catch{return null}}_onImageError(t){!t||this._retriedPaths.has(t)||(this._retriedPaths.add(t),this._enqueueMediaFetch(t,{priority:!0,forceRefresh:!0}))}_onRunSwitch(t){let r=t.target?.value||null;this._selectedRunId=r,this._feedbackText="",this._feedbackKind="",this._teardownMediaLoader(),this._loadJournal(r,!0)}async _onSubmitEntry(t){t.preventDefault();let e=this._payload,r=e?.status_entity_id||this._config.entity,s=this._noteText.trim(),o=e?.labels||{};if(!(!this._hass||!r||!s||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let n=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"add_journal_entry",target:{entity_id:r},service_data:{text:s,category:this._category,attach_snapshot:this._photoMode==="capture",use_latest_snapshot:this._photoMode==="latest"},return_response:!0}),c=(n?.response??n??{}).entry??{},h=String(c.snapshot_status||"");if(this._noteText="",this._photoMode="none",h==="dark_period_flowering_guard"){let d=o.saved_photo_blocked_flower||"Entry saved \u2014 live photo blocked during flowering dark period.";this._feedbackText=d,this._feedbackKind="is-warn",ot(d,{host:this,kind:"warning",durationMs:5500})}else if(h==="dark_period_guard"){let d=o.saved_photo_blocked_dark||"Entry saved \u2014 live photo skipped during lights-off.";this._feedbackText=d,this._feedbackKind="is-warn",ot(d,{host:this,kind:"warning",durationMs:5500})}else if(h==="captured"){let d=o.saved_with_photo||"Entry & photo saved.";this._feedbackText="",this._feedbackKind="",ot(d,{host:this,kind:"success"})}else{let d=o.saved_ok||"Entry saved.";this._feedbackText="",this._feedbackKind="",ot(d,{host:this,kind:"success"})}await this._loadJournal(e?.runs?.[0]?.run_id||null,!0)}catch(n){let l=B(n);this._feedbackText=`${o.save_error||"Could not save entry:"} ${l}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDownloadReport(t){let e=this._payload,r=e?.status_entity_id||this._config.entity,s=e?.selected_run,o=e?.labels||{};if(!(!this._hass||!r||!s||this._downloading)){this._downloading=!0,this._feedbackText=o.downloading||"Preparing report\u2026",this._feedbackKind="";try{let n=s.status==="active"?"current":s.run_id,l=await Ce(this._hass,{entityId:r,growboxName:e.growbox||"Growbox",runSelection:n,format:t}),c=(o.downloaded||"Downloaded {filename}").replace("{filename}",l.filename);this._feedbackText="",this._feedbackKind="",ot(c,{host:this,kind:"success"})}catch(n){let l=B(n);this._feedbackText=`${o.download_error||"Download failed:"} ${l}`,this._feedbackKind="is-error"}finally{this._downloading=!1}}}_setLightbox(t){if(!this._lightbox){let e=this.shadowRoot?.activeElement||(typeof document<"u"?document.activeElement:null);this._lightboxTrigger=e}this._lightbox=t,this.updateComplete.then(()=>{this.shadowRoot?.querySelector('[data-close-lightbox="true"]')?.focus?.()})}_closeLightbox(){this._lightbox=null;let t=this._lightboxTrigger;this._lightboxTrigger=null,t&&typeof t.focus=="function"&&this.updateComplete.then(()=>t.focus())}_openSnapshotLightbox(t){let r=(this._payload?.snapshots||[])[t];if(!r||!r.image_url)return;this._enqueueMediaFetch(r.image_url,{priority:!0});let o=(this._payload?.labels||{}).day_prefix||"Day",n=ne(r),l=Ue(r.captured_at,this._resolvedLang());this._setLightbox({path:r.image_url,title:`${o} ${r.run_day} \xB7 ${r.phase_label}`,subtitle:[l,n].filter(Boolean).join(" \xB7 "),snapshotIndex:t})}_openPhotoUrlLightbox(t){if(!t.image_url)return;let r=(this._payload?.snapshots||[]).findIndex(c=>c.image_url===t.image_url);if(r>=0){this._openSnapshotLightbox(r);return}this._enqueueMediaFetch(t.image_url,{priority:!0});let o=(this._payload?.labels||{}).day_prefix||"Day",n=ne(t),l=Ue(t.timestamp_utc,this._resolvedLang());this._setLightbox({path:t.image_url,title:`${o} ${t.run_day??1} \xB7 ${t.phase_label}`,subtitle:[l,n].filter(Boolean).join(" \xB7 "),snapshotIndex:null})}_openTimelapseLightbox(t){if(!t.timelapse_url)return;this._enqueueMediaFetch(t.timelapse_url,{priority:!0});let e=this._payload?.labels||{};this._setLightbox({path:t.timelapse_url,title:`${e.timelapse_title||"Run Timelapse"} \xB7 ${t.run_id}`,subtitle:`${t.snapshot_count} ${e.photos_unit||"photos"}`,snapshotIndex:null})}_stepLightbox(t){let e=this._lightbox,r=this._payload?.snapshots||[];if(!e||e.snapshotIndex==null||r.length<2)return;let s=(e.snapshotIndex+t+r.length)%r.length;this._openSnapshotLightbox(s)}_runOptionLabel(t,e){let r=t.status==="active"?e.status_active||"Active":e.status_completed||"Archived",s=t.run_name?` \u2014 ${t.run_name}`:"";return`${t.run_id}${s} (${r} \xB7 ${t.total_days} d)`}_renderComposer(t,e){let r=t.categories||[],s=!!t.can_capture_snapshot_now,o=!!t.has_camera,n=!!t.has_latest_snapshot,l=t.status_entity_id||this._config.entity,c=this._submitting||!this._noteText.trim()||!l;return p`
      <form class="jr-composer" @submit=${this._onSubmitEntry}>
        <div class="jr-cat-pills" role="group" aria-label=${e.category_label||"Category"}>
          ${r.map(h=>{let d=ci[h.id]||"#607d8b",u=this._category===h.id;return p`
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
          aria-label=${e.note_placeholder||"Grow journal note"}
          maxlength="1000"
          placeholder=${e.note_placeholder||"Add a quick grow note (feeding, training, observation)\u2026"}
          .value=${this._noteText}
          @input=${h=>{this._noteText=h.target?.value||""}}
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
                    📷 ${e.attach_live_photo||"Attach live photo"}
                  </button>
                `:o?p`
                    <span class="jr-guard-note" data-dark-guard="true">
                      🌙
                      ${t.dark_period_light_leak_guard?e.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":e.dark_guard_night||"Lights off \u2014 live photo disabled"}
                    </span>
                  `:m}
            ${n?p`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode==="latest"?"is-active":""}"
                    data-photo-mode="latest"
                    aria-pressed=${this._photoMode==="latest"?"true":"false"}
                    @click=${()=>{this._photoMode=this._photoMode==="latest"?"none":"latest"}}
                  >
                    🖼 ${e.link_latest_photo||"Link latest snapshot"}
                  </button>
                `:m}
          </div>

          <button type="submit" class="jr-submit-btn" ?disabled=${c}>
            ${this._submitting?e.saving||"Saving\u2026":e.add_btn||"Add entry"}
          </button>
        </div>
      </form>
    `}_renderGallery(t,e,r){if(!e.length&&!t.timelapse_url)return m;let s=r.day_prefix||"Day";return p`
      <div class="jr-gallery-wrap">
        <div class="jr-subhead">
          <span>📷 ${r.photos_heading||"Photo Timeline"} (${e.length})</span>
          ${t.timelapse_url?p`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-open-timelapse="true"
                  @click=${()=>this._openTimelapseLightbox(t)}
                >
                  ▶ ${r.play_timelapse||"Play Timelapse GIF"}
                </button>
              `:m}
        </div>
        ${e.length?p`
              <div class="jr-strip">
                ${e.map((o,n)=>{let l=o.image_url?this._mediaUrls[o.image_url]:null,c=ne(o);return p`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-snap-idx=${String(n)}
                      data-media-path=${o.image_url||m}
                      @click=${()=>this._openSnapshotLightbox(n)}
                    >
                      ${l?p`<img
                            class="jr-thumb-img"
                            src=${l}
                            alt=${`${s} ${o.run_day} ${o.phase_label}`}
                            @error=${()=>this._onImageError(o.image_url)}
                          />`:p`<div class="jr-thumb-placeholder">📷 …</div>`}
                      <div class="jr-thumb-meta">
                        <strong>${s} ${o.run_day}</strong> · ${o.phase_label}
                      </div>
                      ${c?p`<div class="jr-thumb-meta">${c}</div>`:m}
                    </button>
                  `})}
              </div>
            `:m}
      </div>
    `}_renderTimelineItem(t,e){let r=this._resolvedLang(),s=Ue(t.timestamp_utc,r),o=e.day_prefix||"Day",n=ne(t),l=t.image_url?this._mediaUrls[t.image_url]:null;if(t.kind==="phase"){let h=t.duration_days!=null?`${t.duration_days} ${e.days_unit||"d"}`:e.phase_ongoing||"ongoing";return p`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">🌱 ${t.phase_label} · ${h}</span>
              <span>${s}</span>
            </div>
            ${t.custom_recipe_name?p`<div class="jr-climate-line">
                  ${e.recipe_label||"Recipe"}: ${t.custom_recipe_name}
                </div>`:m}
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
            ${n?p`<div class="jr-climate-line">${n}</div>`:m}
          </div>
          ${t.image_url?p`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${t.image_url}
                  aria-label=${e.open_photo||"Open photo"}
                  @click=${()=>this._openPhotoUrlLightbox(t)}
                >
                  ${l?p`<img
                        src=${l}
                        alt=${t.phase_label}
                        @error=${()=>this._onImageError(t.image_url)}
                      />`:p`<span>📷</span>`}
                </button>
              `:m}
        </div>
      `;let c=ci[t.category||"note"]||"#607d8b";return p`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${c}"
        data-timeline-kind="journal"
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${c}"></span>
              ${t.category_label||t.category} · ${o} ${t.run_day??1} ·
              ${t.phase_label}
            </span>
            <span>${s}</span>
          </div>
          <div class="jr-item-text">${t.text}</div>
          ${n?p`<div class="jr-climate-line">${n}</div>`:m}
        </div>
        ${t.image_url?p`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${t.image_url}
                aria-label=${e.open_photo||"Open photo"}
                @click=${()=>this._openPhotoUrlLightbox(t)}
              >
                ${l?p`<img
                      src=${l}
                      alt=${t.phase_label}
                      @error=${()=>this._onImageError(t.image_url)}
                    />`:p`<span>📷</span>`}
              </button>
            `:m}
      </div>
    `}_renderLightbox(t){let e=this._lightbox;if(!e)return m;let r=this._payload?.snapshots||[],s=e.snapshotIndex!=null&&r.length>1;return p`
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
              <div class="jr-lightbox-title" id="jr-lb-title">${e.title}</div>
              ${e.subtitle?p`<div class="jr-lightbox-sub">${e.subtitle}</div>`:m}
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
            ${this._mediaUrls[e.path]?p`<img
                  src=${this._mediaUrls[e.path]}
                  alt=${e.title}
                  @error=${()=>this._onImageError(e.path)}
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
                    ${(e.snapshotIndex??0)+1} / ${r.length}
                  </span>
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${()=>this._stepLightbox(1)}
                  >
                    ${t.next||"Next"} →
                  </button>
                </div>
              `:m}
        </div>
      </div>
    `}render(){let t=this._payload,e=t?.labels||{},r=this._config.show_header!==!1;if(this._error)return p`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;if(!t)return p`<ha-card><div class="jr-empty">${e.loading||"Loading journal\u2026"}</div></ha-card>`;if(!t.found||!t.selected_run)return p`
        <ha-card>
          <div class="jr-empty">
            ${t.empty_message||e.empty_no_growbox||"No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;let s=t.selected_run,o=t.runs||[s],n=t.timeline||[],l=this._filter==="all"?n:n.filter(d=>d.kind===this._filter),c=this._newestFirst?l:[...l].reverse(),h=this._downloading||!(t.status_entity_id||this._config.entity);return p`
      <ha-card>
        ${r?p`
              <div class="jr-header">
                <div class="jr-title">
                  📓 ${e.title||"Grow Journal & Timeline"} · ${t.growbox}
                </div>
              </div>
            `:m}

        <div class="jr-toolbar">
          <select
            class="jr-select kc-select"
            id="jr-run-select"
            aria-label=${e.run_switcher_label||"Select grow run"}
            .value=${s.run_id}
            @change=${this._onRunSwitch}
          >
            ${o.map(d=>p`
                <option value=${d.run_id} ?selected=${d.run_id===s.run_id}>
                  ${this._runOptionLabel(d,e)}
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
          <span class="jr-kpi ${s.status==="active"?"is-active-run":""}">
            ${s.status==="active"?`\u25CF ${s.active_phase_label||e.status_active||"Active"}`:`\u2713 ${e.status_completed||"Archived"}`}
          </span>
          <span class="jr-kpi">${e.day_prefix||"Day"} ${s.total_days}</span>
          ${s.flower_days>0?p`<span class="jr-kpi">🌸 ${s.flower_days} ${e.days_unit||"d"}</span>`:m}
          <span class="jr-kpi">⚡ ${s.total_energy_kwh} kWh</span>
          ${s.average_stability_score!=null?p`<span class="jr-kpi">🛡 ${s.average_stability_score}%</span>`:m}
          <span class="jr-kpi">📝 ${s.journal_count}</span>
          <span class="jr-kpi">📷 ${s.snapshot_count}</span>
        </div>

        ${s.status==="active"?this._renderComposer(t,e):m}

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
              </div>`:m}

        ${s.notes?p`<div class="jr-run-notes">
              <strong>${e.closing_notes||"Closing notes"}:</strong> ${s.notes}
            </div>`:m}

        ${this._renderGallery(s,t.snapshots||[],e)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${[["all",e.filter_all||"All"],["journal",e.filter_notes||"Notes"],["phase",e.filter_phases||"Phases"],["snapshot",e.filter_photos||"Photos"]].map(([d,u])=>p`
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
            ${this._newestFirst?`\u2193 ${e.sort_newest||"Newest"}`:`\u2191 ${e.sort_oldest||"Oldest"}`}
          </button>
        </div>

        ${c.length?p`
              <div class="jr-timeline">
                ${c.map(d=>this._renderTimelineItem(d,e))}
              </div>
            `:p`<div class="jr-empty">${e.empty_timeline||"No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(e)}
    `}};q("kraut-control-journal-card",Be);rt({type:"kraut-control-journal-card",name:"KrautControl Grow Journal & Photo Timeline",description:"Run switcher, quick-add grow notes with automatic climate context, authenticated camera snapshot gallery, timelapse viewer, and 1-click report downloads.",preview:!0});
