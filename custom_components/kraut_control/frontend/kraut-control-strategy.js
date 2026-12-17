// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function J(a,r){typeof customElements<"u"&&!customElements.get(a)&&customElements.define(a,r)}function rt(a){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(r=>r.type===a.type)||window.customCards.push(a))}function we(a,r){let t=a?.language||r?.locale?.language||r?.language;return typeof t=="string"&&t.trim()?t.trim():void 0}var ye=class extends HTMLElement{static async generate(r,t){let e={type:"kraut_control/dashboard_config"},i=we(r,t);i&&(e.language=i);let n=await t.callWS(e);return r?.title?{...n,title:r.title}:n}},xe=class extends HTMLElement{static async generate(r,t){let e={type:"kraut_control/dashboard_config",view:r?.view||"growbox"};r?.growbox&&(e.growbox=r.growbox);let i=we(r,t);return i&&(e.language=i),{...await t.callWS(e),...r?.title?{title:r.title}:{},...r?.icon?{icon:r.icon}:{},...r?.path?{path:r.path}:{}}}},$e=class extends HTMLElement{static async generate(r,t){let e={type:"kraut_control/dashboard_config",section:r?.section||"cockpit"};r?.growbox&&(e.growbox=r.growbox),r?.room&&(e.room=r.room);let i=we(r,t);i&&(e.language=i);let n=await t.callWS(e);return typeof r?.column_span=="number"&&Number.isInteger(r.column_span)&&r.column_span>0?{...n,column_span:r.column_span}:n}};J("ll-strategy-dashboard-kraut-control",ye);J("ll-strategy-view-kraut-control",xe);J("ll-strategy-section-kraut-control",$e);var ne=globalThis,se=ne.ShadowRoot&&(ne.ShadyCSS===void 0||ne.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,ke=Symbol(),dr=new WeakMap,Vt=class{constructor(r,t,e){if(this._$cssResult$=!0,e!==ke)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=r,this.t=t}get styleSheet(){let r=this.o,t=this.t;if(se&&r===void 0){let e=t!==void 0&&t.length===1;e&&(r=dr.get(t)),r===void 0&&((this.o=r=new CSSStyleSheet).replaceSync(this.cssText),e&&dr.set(t,r))}return r}toString(){return this.cssText}},pr=a=>new Vt(typeof a=="string"?a:a+"",void 0,ke),q=(a,...r)=>{let t=a.length===1?a[0]:r.reduce((e,i,n)=>e+(s=>{if(s._$cssResult$===!0)return s.cssText;if(typeof s=="number")return s;throw Error("Value passed to 'css' function must be a 'css' function result: "+s+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(i)+a[n+1],a[0]);return new Vt(t,a,ke)},ur=(a,r)=>{if(se)a.adoptedStyleSheets=r.map(t=>t instanceof CSSStyleSheet?t:t.styleSheet);else for(let t of r){let e=document.createElement("style"),i=ne.litNonce;i!==void 0&&e.setAttribute("nonce",i),e.textContent=t.cssText,a.appendChild(e)}},Se=se?a=>a:a=>a instanceof CSSStyleSheet?(r=>{let t="";for(let e of r.cssRules)t+=e.cssText;return pr(t)})(a):a;var{is:sa,defineProperty:oa,getOwnPropertyDescriptor:la,getOwnPropertyNames:ca,getOwnPropertySymbols:da,getPrototypeOf:pa}=Object,oe=globalThis,hr=oe.trustedTypes,ua=hr?hr.emptyScript:"",ha=oe.reactiveElementPolyfillSupport,Jt=(a,r)=>a,Ce={toAttribute(a,r){switch(r){case Boolean:a=a?ua:null;break;case Object:case Array:a=a==null?a:JSON.stringify(a)}return a},fromAttribute(a,r){let t=a;switch(r){case Boolean:t=a!==null;break;case Number:t=a===null?null:Number(a);break;case Object:case Array:try{t=JSON.parse(a)}catch{t=null}}return t}},mr=(a,r)=>!sa(a,r),gr={attribute:!0,type:String,converter:Ce,reflect:!1,useDefault:!1,hasChanged:mr};Symbol.metadata??=Symbol("metadata"),oe.litPropertyMetadata??=new WeakMap;var mt=class extends HTMLElement{static addInitializer(r){this._$Ei(),(this.l??=[]).push(r)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(r,t=gr){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(r)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(r,t),!t.noAccessor){let e=Symbol(),i=this.getPropertyDescriptor(r,e,t);i!==void 0&&oa(this.prototype,r,i)}}static getPropertyDescriptor(r,t,e){let{get:i,set:n}=la(this.prototype,r)??{get(){return this[t]},set(s){this[t]=s}};return{get:i,set(s){let l=i?.call(this);n?.call(this,s),this.requestUpdate(r,l,e)},configurable:!0,enumerable:!0}}static getPropertyOptions(r){return this.elementProperties.get(r)??gr}static _$Ei(){if(this.hasOwnProperty(Jt("elementProperties")))return;let r=pa(this);r.finalize(),r.l!==void 0&&(this.l=[...r.l]),this.elementProperties=new Map(r.elementProperties)}static finalize(){if(this.hasOwnProperty(Jt("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(Jt("properties"))){let t=this.properties,e=[...ca(t),...da(t)];for(let i of e)this.createProperty(i,t[i])}let r=this[Symbol.metadata];if(r!==null){let t=litPropertyMetadata.get(r);if(t!==void 0)for(let[e,i]of t)this.elementProperties.set(e,i)}this._$Eh=new Map;for(let[t,e]of this.elementProperties){let i=this._$Eu(t,e);i!==void 0&&this._$Eh.set(i,t)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(r){let t=[];if(Array.isArray(r)){let e=new Set(r.flat(1/0).reverse());for(let i of e)t.unshift(Se(i))}else r!==void 0&&t.push(Se(r));return t}static _$Eu(r,t){let e=t.attribute;return e===!1?void 0:typeof e=="string"?e:typeof r=="string"?r.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(r=>this.enableUpdating=r),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(r=>r(this))}addController(r){(this._$EO??=new Set).add(r),this.renderRoot!==void 0&&this.isConnected&&r.hostConnected?.()}removeController(r){this._$EO?.delete(r)}_$E_(){let r=new Map,t=this.constructor.elementProperties;for(let e of t.keys())this.hasOwnProperty(e)&&(r.set(e,this[e]),delete this[e]);r.size>0&&(this._$Ep=r)}createRenderRoot(){let r=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return ur(r,this.constructor.elementStyles),r}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(r=>r.hostConnected?.())}enableUpdating(r){}disconnectedCallback(){this._$EO?.forEach(r=>r.hostDisconnected?.())}attributeChangedCallback(r,t,e){this._$AK(r,e)}_$ET(r,t){let e=this.constructor.elementProperties.get(r),i=this.constructor._$Eu(r,e);if(i!==void 0&&e.reflect===!0){let n=(e.converter?.toAttribute!==void 0?e.converter:Ce).toAttribute(t,e.type);this._$Em=r,n==null?this.removeAttribute(i):this.setAttribute(i,n),this._$Em=null}}_$AK(r,t){let e=this.constructor,i=e._$Eh.get(r);if(i!==void 0&&this._$Em!==i){let n=e.getPropertyOptions(i),s=typeof n.converter=="function"?{fromAttribute:n.converter}:n.converter?.fromAttribute!==void 0?n.converter:Ce;this._$Em=i;let l=s.fromAttribute(t,n.type);this[i]=l??this._$Ej?.get(i)??l,this._$Em=null}}requestUpdate(r,t,e,i=!1,n){if(r!==void 0){let s=this.constructor;if(i===!1&&(n=this[r]),e??=s.getPropertyOptions(r),!((e.hasChanged??mr)(n,t)||e.useDefault&&e.reflect&&n===this._$Ej?.get(r)&&!this.hasAttribute(s._$Eu(r,e))))return;this.C(r,t,e)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(r,t,{useDefault:e,reflect:i,wrapped:n},s){e&&!(this._$Ej??=new Map).has(r)&&(this._$Ej.set(r,s??t??this[r]),n!==!0||s!==void 0)||(this._$AL.has(r)||(this.hasUpdated||e||(t=void 0),this._$AL.set(r,t)),i===!0&&this._$Em!==r&&(this._$Eq??=new Set).add(r))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(t){Promise.reject(t)}let r=this.scheduleUpdate();return r!=null&&await r,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[i,n]of this._$Ep)this[i]=n;this._$Ep=void 0}let e=this.constructor.elementProperties;if(e.size>0)for(let[i,n]of e){let{wrapped:s}=n,l=this[i];s!==!0||this._$AL.has(i)||l===void 0||this.C(i,void 0,n,l)}}let r=!1,t=this._$AL;try{r=this.shouldUpdate(t),r?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(e){throw r=!1,this._$EM(),e}r&&this._$AE(t)}willUpdate(r){}_$AE(r){this._$EO?.forEach(t=>t.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(r)),this.updated(r)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(r){return!0}update(r){this._$Eq&&=this._$Eq.forEach(t=>this._$ET(t,this[t])),this._$EM()}updated(r){}firstUpdated(r){}};mt.elementStyles=[],mt.shadowRootOptions={mode:"open"},mt[Jt("elementProperties")]=new Map,mt[Jt("finalized")]=new Map,ha?.({ReactiveElement:mt}),(oe.reactiveElementVersions??=[]).push("2.1.2");var De=globalThis,fr=a=>a,le=De.trustedTypes,_r=le?le.createPolicy("lit-html",{createHTML:a=>a}):void 0,wr="$lit$",yt=`lit$${Math.random().toFixed(9).slice(2)}$`,kr="?"+yt,ga=`<${kr}>`,Tt=document,Qt=()=>Tt.createComment(""),Xt=a=>a===null||typeof a!="object"&&typeof a!="function",Pe=Array.isArray,ma=a=>Pe(a)||typeof a?.[Symbol.iterator]=="function",Me=`[ 	
\f\r]`,Zt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,br=/-->/g,vr=/>/g,Ct=RegExp(`>|${Me}(?:([^\\s"'>=/]+)(${Me}*=${Me}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),yr=/'/g,xr=/"/g,Sr=/^(?:script|style|textarea|title)$/i,je=a=>(r,...t)=>({_$litType$:a,strings:r,values:t}),p=je(1),Q=je(2),kn=je(3),ft=Symbol.for("lit-noChange"),m=Symbol.for("lit-nothing"),$r=new WeakMap,Mt=Tt.createTreeWalker(Tt,129);function Cr(a,r){if(!Pe(a)||!a.hasOwnProperty("raw"))throw Error("invalid template strings array");return _r!==void 0?_r.createHTML(r):r}var fa=(a,r)=>{let t=a.length-1,e=[],i,n=r===2?"<svg>":r===3?"<math>":"",s=Zt;for(let l=0;l<t;l++){let o=a[l],c,u,d=-1,h=0;for(;h<o.length&&(s.lastIndex=h,u=s.exec(o),u!==null);)h=s.lastIndex,s===Zt?u[1]==="!--"?s=br:u[1]!==void 0?s=vr:u[2]!==void 0?(Sr.test(u[2])&&(i=RegExp("</"+u[2],"g")),s=Ct):u[3]!==void 0&&(s=Ct):s===Ct?u[0]===">"?(s=i??Zt,d=-1):u[1]===void 0?d=-2:(d=s.lastIndex-u[2].length,c=u[1],s=u[3]===void 0?Ct:u[3]==='"'?xr:yr):s===xr||s===yr?s=Ct:s===br||s===vr?s=Zt:(s=Ct,i=void 0);let g=s===Ct&&a[l+1].startsWith("/>")?" ":"";n+=s===Zt?o+ga:d>=0?(e.push(c),o.slice(0,d)+wr+o.slice(d)+yt+g):o+yt+(d===-2?l:g)}return[Cr(a,n+(a[t]||"<?>")+(r===2?"</svg>":r===3?"</math>":"")),e]},te=class a{constructor({strings:r,_$litType$:t},e){let i;this.parts=[];let n=0,s=0,l=r.length-1,o=this.parts,[c,u]=fa(r,t);if(this.el=a.createElement(c,e),Mt.currentNode=this.el.content,t===2||t===3){let d=this.el.content.firstChild;d.replaceWith(...d.childNodes)}for(;(i=Mt.nextNode())!==null&&o.length<l;){if(i.nodeType===1){if(i.hasAttributes())for(let d of i.getAttributeNames())if(d.endsWith(wr)){let h=u[s++],g=i.getAttribute(d).split(yt),b=/([.?@])?(.*)/.exec(h);o.push({type:1,index:n,name:b[2],strings:g,ctor:b[1]==="."?Le:b[1]==="?"?Ae:b[1]==="@"?Ee:jt}),i.removeAttribute(d)}else d.startsWith(yt)&&(o.push({type:6,index:n}),i.removeAttribute(d));if(Sr.test(i.tagName)){let d=i.textContent.split(yt),h=d.length-1;if(h>0){i.textContent=le?le.emptyScript:"";for(let g=0;g<h;g++)i.append(d[g],Qt()),Mt.nextNode(),o.push({type:2,index:++n});i.append(d[h],Qt())}}}else if(i.nodeType===8)if(i.data===kr)o.push({type:2,index:n});else{let d=-1;for(;(d=i.data.indexOf(yt,d+1))!==-1;)o.push({type:7,index:n}),d+=yt.length-1}n++}}static createElement(r,t){let e=Tt.createElement("template");return e.innerHTML=r,e}};function Pt(a,r,t=a,e){if(r===ft)return r;let i=e!==void 0?t._$Co?.[e]:t._$Cl,n=Xt(r)?void 0:r._$litDirective$;return i?.constructor!==n&&(i?._$AO?.(!1),n===void 0?i=void 0:(i=new n(a),i._$AT(a,t,e)),e!==void 0?(t._$Co??=[])[e]=i:t._$Cl=i),i!==void 0&&(r=Pt(a,i._$AS(a,r.values),i,e)),r}var Te=class{constructor(r,t){this._$AV=[],this._$AN=void 0,this._$AD=r,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(r){let{el:{content:t},parts:e}=this._$AD,i=(r?.creationScope??Tt).importNode(t,!0);Mt.currentNode=i;let n=Mt.nextNode(),s=0,l=0,o=e[0];for(;o!==void 0;){if(s===o.index){let c;o.type===2?c=new ee(n,n.nextSibling,this,r):o.type===1?c=new o.ctor(n,o.name,o.strings,this,r):o.type===6&&(c=new Re(n,this,r)),this._$AV.push(c),o=e[++l]}s!==o?.index&&(n=Mt.nextNode(),s++)}return Mt.currentNode=Tt,i}p(r){let t=0;for(let e of this._$AV)e!==void 0&&(e.strings!==void 0?(e._$AI(r,e,t),t+=e.strings.length-2):e._$AI(r[t])),t++}},ee=class a{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(r,t,e,i){this.type=2,this._$AH=m,this._$AN=void 0,this._$AA=r,this._$AB=t,this._$AM=e,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let r=this._$AA.parentNode,t=this._$AM;return t!==void 0&&r?.nodeType===11&&(r=t.parentNode),r}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(r,t=this){r=Pt(this,r,t),Xt(r)?r===m||r==null||r===""?(this._$AH!==m&&this._$AR(),this._$AH=m):r!==this._$AH&&r!==ft&&this._(r):r._$litType$!==void 0?this.$(r):r.nodeType!==void 0?this.T(r):ma(r)?this.k(r):this._(r)}O(r){return this._$AA.parentNode.insertBefore(r,this._$AB)}T(r){this._$AH!==r&&(this._$AR(),this._$AH=this.O(r))}_(r){this._$AH!==m&&Xt(this._$AH)?this._$AA.nextSibling.data=r:this.T(Tt.createTextNode(r)),this._$AH=r}$(r){let{values:t,_$litType$:e}=r,i=typeof e=="number"?this._$AC(r):(e.el===void 0&&(e.el=te.createElement(Cr(e.h,e.h[0]),this.options)),e);if(this._$AH?._$AD===i)this._$AH.p(t);else{let n=new Te(i,this),s=n.u(this.options);n.p(t),this.T(s),this._$AH=n}}_$AC(r){let t=$r.get(r.strings);return t===void 0&&$r.set(r.strings,t=new te(r)),t}k(r){Pe(this._$AH)||(this._$AH=[],this._$AR());let t=this._$AH,e,i=0;for(let n of r)i===t.length?t.push(e=new a(this.O(Qt()),this.O(Qt()),this,this.options)):e=t[i],e._$AI(n),i++;i<t.length&&(this._$AR(e&&e._$AB.nextSibling,i),t.length=i)}_$AR(r=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);r!==this._$AB;){let e=fr(r).nextSibling;fr(r).remove(),r=e}}setConnected(r){this._$AM===void 0&&(this._$Cv=r,this._$AP?.(r))}},jt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(r,t,e,i,n){this.type=1,this._$AH=m,this._$AN=void 0,this.element=r,this.name=t,this._$AM=i,this.options=n,e.length>2||e[0]!==""||e[1]!==""?(this._$AH=Array(e.length-1).fill(new String),this.strings=e):this._$AH=m}_$AI(r,t=this,e,i){let n=this.strings,s=!1;if(n===void 0)r=Pt(this,r,t,0),s=!Xt(r)||r!==this._$AH&&r!==ft,s&&(this._$AH=r);else{let l=r,o,c;for(r=n[0],o=0;o<n.length-1;o++)c=Pt(this,l[e+o],t,o),c===ft&&(c=this._$AH[o]),s||=!Xt(c)||c!==this._$AH[o],c===m?r=m:r!==m&&(r+=(c??"")+n[o+1]),this._$AH[o]=c}s&&!i&&this.j(r)}j(r){r===m?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,r??"")}},Le=class extends jt{constructor(){super(...arguments),this.type=3}j(r){this.element[this.name]=r===m?void 0:r}},Ae=class extends jt{constructor(){super(...arguments),this.type=4}j(r){this.element.toggleAttribute(this.name,!!r&&r!==m)}},Ee=class extends jt{constructor(r,t,e,i,n){super(r,t,e,i,n),this.type=5}_$AI(r,t=this){if((r=Pt(this,r,t,0)??m)===ft)return;let e=this._$AH,i=r===m&&e!==m||r.capture!==e.capture||r.once!==e.once||r.passive!==e.passive,n=r!==m&&(e===m||i);i&&this.element.removeEventListener(this.name,this,e),n&&this.element.addEventListener(this.name,this,r),this._$AH=r}handleEvent(r){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,r):this._$AH.handleEvent(r)}},Re=class{constructor(r,t,e){this.element=r,this.type=6,this._$AN=void 0,this._$AM=t,this.options=e}get _$AU(){return this._$AM._$AU}_$AI(r){Pt(this,r)}};var _a=De.litHtmlPolyfillSupport;_a?.(te,ee),(De.litHtmlVersions??=[]).push("3.3.3");var Mr=(a,r,t)=>{let e=t?.renderBefore??r,i=e._$litPart$;if(i===void 0){let n=t?.renderBefore??null;e._$litPart$=i=new ee(r.insertBefore(Qt(),n),n,void 0,t??{})}return i._$AI(a),i};var Ie=globalThis,V=class extends mt{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let r=super.createRenderRoot();return this.renderOptions.renderBefore??=r.firstChild,r}update(r){let t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(r),this._$Do=Mr(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return ft}};V._$litElement$=!0,V.finalized=!0,Ie.litElementHydrateSupport?.({LitElement:V});var ba=Ie.litElementPolyfillSupport;ba?.({LitElement:V});(Ie.litElementVersions??=[]).push("4.2.2");function B(a,r="Unknown error"){if(a instanceof Error)return a.message.trim()||a.name||r;if(typeof a=="string")return a.trim()||r;if(a&&typeof a=="object"){let t=a;if(typeof t.message=="string"&&t.message.trim())return t.message.trim();let e=t.error;if(e&&typeof e=="object"){let i=e.message;if(typeof i=="string"&&i.trim())return i.trim()}if(typeof e=="string"&&e.trim())return e.trim();if(typeof t.code=="string"&&t.code.trim())return t.code.trim();try{let i=JSON.stringify(a);if(i&&i!=="{}")return i}catch{}}return r}var it=q`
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
`,It=q`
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
`,xt=q`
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
`,ut=q`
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
`;var Tr="kc-fallback-toast",Ft=null;function va(){return typeof document>"u"?!1:!!document.querySelector("home-assistant")}function ya(){Ft!==null&&(clearTimeout(Ft),Ft=null),typeof document<"u"&&document.getElementById(Tr)?.remove()}function xa(a,r,t){if(typeof document>"u"||!document.body)return;ya();let e=document.createElement("div");e.id=Tr,e.className=`kc-fallback-toast is-${r}`,e.setAttribute("role","status"),e.setAttribute("aria-live","polite"),e.textContent=a;let i=r==="success"?"var(--success-color, #2e7d32)":r==="warning"?"var(--warning-color, #ed6c02)":r==="error"?"var(--error-color, #d32f2f)":"var(--primary-color, #03a9f4)";e.style.cssText=["position: fixed","bottom: 20px","left: 50%","transform: translateX(-50%)","z-index: 9999","max-width: min(92vw, 460px)","padding: 10px 16px","border-radius: 10px","background: var(--card-background-color, #1f242c)","color: var(--primary-text-color, #f5f5f5)",`border-left: 4px solid ${i}`,"box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28)","font-size: 0.875rem","line-height: 1.4","pointer-events: auto"].join("; "),document.body.appendChild(e),t>0&&typeof setTimeout=="function"&&(Ft=setTimeout(()=>{Ft=null,e.remove()},t),Ft.unref?.())}function et(a,r={}){let t=String(a??"").trim();if(!t)return;let e=typeof r.durationMs=="number"&&r.durationMs>=0?r.durationMs:4e3,i=r.kind??"info",n=()=>typeof CustomEvent>"u"?null:new CustomEvent("hass-notification",{bubbles:!0,composed:!0,detail:{message:t,duration:e}}),s=!1,l=r.host;if(l&&typeof l.dispatchEvent=="function"){let o=n();o&&(l.dispatchEvent(o),typeof Node<"u"&&l instanceof Node&&l.isConnected&&(s=!0))}if(!s&&typeof window<"u"&&typeof window.dispatchEvent=="function"){let o=n();o&&window.dispatchEvent(o)}!r.disableFallback&&!va()&&xa(t,i,e)}var Lr={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},Er={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"}};function Ar(a){let r=String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0];return Lr[r]||Lr.en}function ce(a){return String(a||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function $a(a,r="current",t="markdown",e=new Date){let n=Er[t==="json"?"json":"markdown"],s=e.toISOString().slice(0,10),l=ce(a),o=ce(r);return`kraut-control-${l}-${o}-${s}.${n.ext}`}function wa(a,r="markdown"){let t=a,e=t?.response??t??{},i=r==="json"?"json":"markdown",n=Er[i],s="";return i==="markdown"?s=String(e.content??e.markdown??""):s=`${JSON.stringify(e,null,2)}
`,{content:s,mimeType:n.mimeType,ext:n.ext}}function ka({content:a,mimeType:r,filename:t}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let e=new Blob([a],{type:r}),i=URL.createObjectURL(e);try{let n=document.createElement("a");n.href=i,n.download=t,n.rel="noopener",n.style.display="none",document.body?.appendChild?.(n),n.click(),n.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(i),1e3)?.unref?.():URL.revokeObjectURL?.(i)}}function Sa(a){if(!a)return null;let r=/filename\*=UTF-8''([^;\r\n]+)/i.exec(a);if(r&&r[1])try{return decodeURIComponent(r[1].trim())}catch{return r[1].trim()}let t=/filename="([^"]+)"/i.exec(a);if(t&&t[1])return t[1].trim();let e=/filename=([^;\r\n]+)/i.exec(a);return e&&e[1]?e[1].trim():null}async function Rr(a,{url:r,growboxName:t="Growbox",runSelection:e="current",now:i=new Date}){if(!a||typeof a.fetchWithAuth!="function")throw new Error("Authenticated HTTP fetch unavailable");if(!r)throw new Error("Missing ZIP export URL");if(typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let n=await a.fetchWithAuth(r);if(!n.ok){let h=`HTTP ${n.status}`;try{let g=(await n.text()).trim();g&&g.length<=240&&(h=g)}catch{}throw new Error(h)}let s=await n.blob(),l=i.toISOString().slice(0,10),o=`kraut-control-${ce(t)}-${ce(e)}-${l}.zip`,c=typeof n.headers?.get=="function"?n.headers.get("content-disposition"):null,u=Sa(c)||o,d=URL.createObjectURL(s);try{let h=document.createElement("a");h.href=d,h.download=u,h.rel="noopener",h.style.display="none",document.body?.appendChild?.(h),h.click(),h.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(d),1e3)?.unref?.():URL.revokeObjectURL?.(d)}return{filename:u,bytes:s.size}}async function Ne(a,{entityId:r,growboxName:t="Growbox",runSelection:e="current",format:i="markdown"}){if(!a||typeof a.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!r)throw new Error("Missing growbox status entity");let n=i==="json"?"json":"markdown",s=String(e||"current").trim(),l=s==="latest"||s==="all"||/^run-\d+$/i.test(s)?s:"current",o=await a.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:r},service_data:{run_selection:l,format:n,include_statistics:!0,include_timelapse:!1,save_to_file:!1},return_response:!0}),c=wa(o,n),u=$a(t,l,n);return ka({content:c.content,mimeType:c.mimeType,filename:u}),{filename:u,bytes:c.content.length}}var Fe=class extends V{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=[it,It,ut,q`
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
    `]}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){let e=this._langKey;this._hass=t;let i=this._resolvedLang();i!==e&&(this._langKey=i),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let i=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;i?.found&&i.status_entity_id?(this._resolvedEntity=i.status_entity_id,this._hydrateRetryAfterMs=0,!this._resolvedName&&i.growbox&&(this._resolvedName=i.growbox)):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}async _handleDownload(t){let e=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!e)return;let i=Ar(this._resolvedLang());this._busy=!0,this._statusText=i.busy,this._statusKind="";try{let n=await Ne(this._hass,{entityId:e,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:t}),s=i.done.replace("{filename}",n.filename);this._statusText="",this._statusKind="",et(s,{host:this,kind:"success"})}catch(n){let s=B(n);this._statusText=`${i.error} ${s}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(t){let i=t.target?.value;(i==="current"||i==="latest"||i==="all")&&(this._scope=i)}render(){let t=Ar(this._langKey),e=!!(this._config.entity||this._resolvedEntity),i=this._busy||!e;return p`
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
    `}};J("kraut-control-report-download-card",Fe);rt({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON).",preview:!0});var Oe=class extends V{constructor(){super();this._pinned=!1;this._outsideListening=!1;this._onDocPointerDown=t=>{(typeof t.composedPath=="function"?t.composedPath():[]).includes(this)||this._close()};this._onKeyDown=t=>{t.key==="Escape"&&this._open&&(t.stopPropagation(),this._close())};this.text="",this.label="",this.position="top",this._open=!1}static{this.styles=q`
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
    `}};J("kc-tooltip",Oe);function st(a,r){return r||a?.locale?.language||a?.language||"en"}function Nt(a){return String(a||"").trim().toLowerCase().replace("_","-").split("-")[0]==="de"}function _t(a){a?.unref?.()}function de(a){if(a===void 0)return"";let r=Number(a);return Number.isFinite(r)?String(Math.round(r*2)/2):a}function pe(a,r){r&&a.dispatchEvent(new CustomEvent("hass-more-info",{detail:{entityId:r},bubbles:!0,composed:!0}))}var Dr={en:{headingFallback:"Controller status",resumeBtn:"Resume Autopilot",resumedToast:"Autopilot resumed",resumeError:"Could not resume Autopilot:",waiting:"Waiting for KrautControl status\u2026",unavailable:"Status unavailable",heldPrefix:"Manual hold:",pausedDevices:"{count} paused",states:{optimal:"Optimal",out_of_range:"Out of target",cooling_passive:"Cooling (passive exhaust)",cooling_active:"Cooling (active)",heating:"Heating",humidifying:"Humidifying",dehumidifying:"Dehumidifying",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Paused (door open)",paused_window_open:"Paused (room window open)",paused_maintenance:"Maintenance pause",inspection_light:"Inspection light active",manual_override:"Manual override hold",advisor_observing:"Advisor observing",standby:"Standby",fault_empty_tank:"Check appliance water tank",emergency_thermal_cutoff:"Emergency thermal light cutoff",emergency_leak_lockout:"Emergency water-leak lockout",unknown:"Unknown",unavailable:"Unavailable"},priorities:{P0:"P0 Safety: Emergency cutoffs (over-temperature, water leak, flowering dark guard) \u2014 highest priority.",P1:"P1 Mold Guard: Botrytis dew-point & high-RH ceiling protection.",P2:"P2 Climate: Active temperature, humidity, and Leaf-VPD regulation.",P3:"P3 Optimization: Passive exhaust, baseline airflow, and CO2 enrichment.",P4:"P4 Convenience: Quiet hours and comfort limits."}},de:{headingFallback:"Regler-Status",resumeBtn:"Autopilot fortsetzen",resumedToast:"Autopilot fortgesetzt",resumeError:"Autopilot konnte nicht fortgesetzt werden:",waiting:"Warte auf KrautControl-Status\u2026",unavailable:"Status nicht verf\xFCgbar",heldPrefix:"Manuelle Haltezeit:",pausedDevices:"{count} pausiert",states:{optimal:"Optimal",out_of_range:"Au\xDFerhalb Zielband",cooling_passive:"K\xFChlung (Passive Abluft)",cooling_active:"K\xFChlung (Aktiv)",heating:"Heizen",humidifying:"Befeuchten",dehumidifying:"Entfeuchten",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Pausiert (Zeltt\xFCr offen)",paused_window_open:"Pausiert (Raumfenster offen)",paused_maintenance:"Wartungspause",inspection_light:"Inspektionslicht aktiv",manual_override:"Manuelle \xDCbersteuerung",advisor_observing:"Advisor beobachtet",standby:"Standby",fault_empty_tank:"Wassertank pr\xFCfen",emergency_thermal_cutoff:"Thermische Licht-Notabschaltung",emergency_leak_lockout:"Not-Aus Wasserleck",unknown:"Unbekannt",unavailable:"Nicht verf\xFCgbar"},priorities:{P0:"P0 Sicherheit: Notabschaltungen (\xDCbertemperatur, Wasserleck, Bl\xFCte-Nachtschutz) \u2014 h\xF6chste Priorit\xE4t.",P1:"P1 Schimmelschutz: Schutz vor Kondensation, Taupunkt-Unterschreitung und Schimmel-Feuchtegrenze.",P2:"P2 Klima: Aktive Temperatur-, Luftfeuchte- und Blatt-VPD-Regelung.",P3:"P3 Optimierung: Passive Abluft, Grundumluft und CO2-Anreicherung.",P4:"P4 Komfort: Nachtruhe und Komfort-Begrenzungen."}}},Ca=new Set(["paused_maintenance","paused_door_open","paused_window_open","manual_override","inspection_light"]);function Ma(a){switch(a){case"optimal":return{tone:"green",icon:"mdi:check-circle-outline"};case"cooling_passive":return{tone:"blue",icon:"mdi:fan"};case"cooling_active":return{tone:"blue",icon:"mdi:snowflake"};case"heating":return{tone:"blue",icon:"mdi:fire"};case"humidifying":return{tone:"blue",icon:"mdi:water-plus"};case"dehumidifying":return{tone:"blue",icon:"mdi:water-minus"};case"pre_dark_purge":return{tone:"blue",icon:"mdi:weather-sunset-down"};case"out_of_range":return{tone:"amber",icon:"mdi:alert-outline"};case"paused_door_open":return{tone:"amber",icon:"mdi:door-open"};case"paused_window_open":return{tone:"amber",icon:"mdi:window-open-variant"};case"paused_maintenance":return{tone:"amber",icon:"mdi:pause-circle-outline"};case"inspection_light":return{tone:"amber",icon:"mdi:flashlight"};case"manual_override":return{tone:"orange",icon:"mdi:hand-back-left-outline"};case"emergency_leak_lockout":return{tone:"red",icon:"mdi:water-alert"};case"emergency_thermal_cutoff":return{tone:"red",icon:"mdi:thermometer-alert"};case"fault_empty_tank":return{tone:"red",icon:"mdi:cup-off-outline"};case"advisor_observing":return{tone:"cyan",icon:"mdi:eye-outline"};default:return{tone:"grey",icon:"mdi:power-standby"}}}function Ta(a){if(typeof a!="string"||!a.trim())return null;let r=/^P([0-4])/i.exec(a.trim());return r?`P${r[1]}`:null}function La(a,r){if(!r||!a)return!1;if(Ca.has(a.state))return!0;let t=a.attributes??{};if(t.maintenance_pause_active===!0||t.inspection_light_active===!0||t.manual_override_active===!0)return!0;let e=Number(t.excluded_actuators_count??0);return Number.isFinite(e)&&e>0}function Pr(a){return Nt(a)?"de":"en"}var ze=class extends V{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._resolvedEntity=null,this._busy=!1,this._error=null,this._stateSig=""}static{this.styles=[it,ut,q`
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
    `]}static{this.properties={_config:{state:!0},_resolvedEntity:{state:!0},_busy:{state:!0},_error:{state:!0},_stateSig:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-status-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,this._error=null,this._syncStateSignature(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){this._hass=t,this._syncStateSignature(),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return st(this._hass,this._config.language)}_entityId(){return this._config.entity||this._resolvedEntity||null}_syncStateSignature(){let t=this._resolvedLang(),e=this._entityId(),i=e&&this._hass?.states?this._hass.states[e]:void 0,n=i?.attributes??{},s=[t,e||"",i?.state??"",String(n.status_reason??""),String(n.active_priority??""),String(n.advisor_recommendation??""),String(n.excluded_actuators_count??""),String(n.maintenance_pause_active??""),String(n.inspection_light_active??""),String(n.manual_override_active??""),Array.isArray(n.manual_override_names)?n.manual_override_names.join(","):""].join("|");s!==this._stateSig&&(this._stateSig=s)}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let i=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;i?.found&&i.status_entity_id?(this._resolvedEntity=i.status_entity_id,this._hydrateRetryAfterMs=0,this._syncStateSignature()):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}_openMoreInfo(){let t=this._entityId();t&&pe(this,t)}_onBodyKeyDown(t){(t.key==="Enter"||t.key===" ")&&(t.preventDefault(),this._openMoreInfo())}async _onResumeClick(t){t.stopPropagation();let e=this._config.resume_entity;if(!this._hass||!e||this._busy)return;let i=Dr[Pr(this._resolvedLang())];this._busy=!0,this._error=null;try{typeof this._hass.callService=="function"?await this._hass.callService("button","press",{entity_id:e}):typeof this._hass.callWS=="function"&&await this._hass.callWS({type:"call_service",domain:"button",service:"press",service_data:{entity_id:e}}),et(i.resumedToast,{host:this,kind:"success"})}catch(n){this._error=`${i.resumeError} ${B(n)}`}finally{this._busy=!1}}_formatStateTitle(t,e){if(typeof this._hass?.formatEntityState=="function")try{let i=this._hass.formatEntityState(t);if(i&&i!==t.state)return i}catch{}return e.states[t.state]||t.state}_buildSubtitle(t,e){let i=t.attributes??{},n=t.state;if(n==="advisor_observing"){let o=String(i.advisor_recommendation??"").trim();if(o)return o}let s=Array.isArray(i.manual_override_names)?i.manual_override_names.map(o=>String(o)).filter(Boolean):[];if(n==="manual_override"&&s.length>0)return`${e.heldPrefix} ${s.join(", ")}`;let l=String(i.status_reason??"").trim();return l||(n==="unavailable"||n==="unknown"?e.unavailable:"")}render(){let t=Dr[Pr(this._resolvedLang())],e=this._entityId(),i=e&&this._hass?.states?this._hass.states[e]:void 0;if(!i)return p`
        <ha-card class="tone-grey">
          <div class="st-hint">${t.waiting}</div>
        </ha-card>
      `;let n=i.attributes??{},s=Ma(i.state),l=this._formatStateTitle(i,t),o=this._buildSubtitle(i,t),c=Ta(n.active_priority),u=c&&t.priorities[c]||"",d=Number(n.excluded_actuators_count??0),h=Array.isArray(n.excluded_actuator_names)?n.excluded_actuator_names.map(b=>String(b)).filter(Boolean):[],g=La(i,this._config.resume_entity);return p`
      <ha-card class="tone-${s.tone}">
        <div class="st-main">
          <button
            type="button"
            class="st-icon-wrap"
            aria-label=${this._config.name||t.headingFallback}
            @click=${this._openMoreInfo}
          >
            <ha-icon icon=${s.icon}></ha-icon>
          </button>

          <div
            class="st-body"
            role="button"
            tabindex="0"
            @click=${this._openMoreInfo}
            @keydown=${this._onBodyKeyDown}
          >
            <div class="st-top-row">
              <span class="st-state-title">${l}</span>
              <span class="st-meta-badges">
                ${Number.isFinite(d)&&d>0?p`
                      <span
                        class="st-paused-chip"
                        title=${h.join(", ")}
                      >
                        ${t.pausedDevices.replace("{count}",String(d))}
                      </span>
                    `:m}
                ${c?p`
                      <span class="st-prio prio-${c.toLowerCase()}">
                        ${c}
                        ${u?p`<kc-tooltip
                              label=${c}
                              text=${u}
                            ></kc-tooltip>`:m}
                      </span>
                    `:m}
              </span>
            </div>

            ${o?p`<div class="st-reason">${o}</div>`:m}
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
    `}};J("kraut-control-status-card",ze);rt({type:"kraut-control-status-card",name:"KrautControl Controller Status",description:"Multi-line growbox controller status card with semantic accent bar, P0\u2013P4 priority context, and direct Resume Autopilot action.",preview:!0});var Aa=6e4;function Ea(a,r){let t=r.trim();if(!t)return a||"/";if(t.startsWith("/"))return t;let i=(a||"").replace(/\/+$/,"").split("/").filter(Boolean);return i.length>=2?`/${i.slice(0,-1).join("/")}/${t}`:i.length===1?`/${i[0]}/${t}`:`/${t}`}function Ra(a){let r=a.labels??{},t=Math.max(1,Number(a.run_day??1)),e=Math.max(0,Number(a.snapshot_count??0)),i=Math.max(0,Number(a.journal_count??0)),n=[(r.day_count??"Day {count}").replace("{count}",String(t))];if(a.has_camera||e>0){let l=e===1?r.photo_singular??"{count} photo":r.photo_plural??"{count} photos";n.push(l.replace("{count}",String(e)))}let s=i===1?r.note_singular??"{count} note":r.note_plural??"{count} notes";return n.push(s.replace("{count}",String(i))),n.join(" \xB7 ")}function Da(a){let r=a.labels??{},t=Math.max(0,Number(a.devices_total??0)),e=Math.max(0,Number(a.devices_active??0)),i=Math.max(0,Number(a.devices_paused??0));if(t===0)return r.no_devices??"Offsets & tuning";let n=(r.active_count??"{count} active").replace("{count}",String(e)),s=(r.paused_count??"{count} paused").replace("{count}",String(i));return`${n} \xB7 ${s}`}var Ue=class extends V{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[it,xt,ut,q`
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
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-nav-card",journal_path:"growbox-journal",devices_path:"growbox-devices"}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){let t=setInterval(()=>{typeof document<"u"&&document.visibilityState==="hidden"||(this._lastFetchKey="",this._maybeRefresh())},Aa);_t(t),this._timerId=t}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return st(this._hass,this._config.language)}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",i=this._config.entity||"",n=this._hass?.states,s=this._data?.status_entity_id||i,l=this._data?.run_day_entity_id||"",o=this._data?.phase_entity_id||"",c=s&&n?n[s]:void 0,u=c?`${c.state}|${String(c.attributes?.excluded_actuators_count??"")}|${String(c.attributes?.manual_override_active??"")}|${c.last_updated??""}`:"",d=l&&n?n[l]?.state??"":"",h=o&&n?n[o]?.state??"":"",g=(this._data?.actuator_entity_ids??[]).map(b=>n?n[b]?.state??"":"").join(",");return`${t}|${e}|${i}|${u}|${d}|${h}|${g}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/nav_summary",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let n=await this._hass.callWS(i);if(e!==this._fetchSeq)return;this._data=n,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(e!==this._fetchSeq)return;this._error=B(i),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_navigate(t){if(!t||typeof window>"u")return;let e=Ea(window.location?.pathname??"",t);window.history&&typeof window.history.pushState=="function"&&window.history.pushState(null,"",e),window.dispatchEvent(new CustomEvent("location-changed",{detail:{replace:!1}}))}render(){if(this._error)return p`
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
      `;let t=this._data,e=this._config.journal_path,i=this._config.devices_path,n=this._config.show_devices!==!1&&!!i,s=Number(t?.devices_paused??0),l=Number(t?.devices_fault??0),o=t?Ra(t):this._lbl("loading","Loading\u2026"),c=t?Da(t):this._lbl("loading","Loading\u2026"),u=l>0?"is-danger":s>0?"is-warn":"";return p`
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
                    <span class="nav-sub">${o}</span>
                  </span>
                  <span class="nav-right" aria-hidden="true">
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                    ></ha-icon>
                  </span>
                </button>
              `:m}
          ${n?p`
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
                    <span class="nav-sub">${c}</span>
                  </span>
                  <span class="nav-right">
                    ${l>0?p`
                          <span class="nav-badge is-danger">
                            ${this._lbl("fault_badge","{count} fault").replace("{count}",String(l))}
                          </span>
                        `:s>0?p`
                            <span class="nav-badge is-warn">
                              ${this._lbl("paused_badge","{count} paused").replace("{count}",String(s))}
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
    `}};J("kraut-control-nav-card",Ue);rt({type:"kraut-control-nav-card",name:"KrautControl Subview Navigation",description:"Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, and pause counters.",preview:!0});var ht=400,pt=160,Ke=90,jr=300*1e3,Ir={"6h":6,"24h":24,"7d":168},He={vpd:"#0ea5e9",temp:"#f59e0b",rh:"#3b82f6"};function Ot(a){if(typeof a=="number")return Number.isFinite(a)?Math.abs(a)<1e12?a*1e3:a:null;if(typeof a=="string"){let r=a.trim();if(!r)return null;let t=Number(r);if(Number.isFinite(t))return Math.abs(t)<1e12?t*1e3:t;let e=Date.parse(r);return Number.isFinite(e)?e:null}return null}function Lt(a){if(typeof a=="number")return Number.isFinite(a)?a:null;if(typeof a=="string"){let r=a.trim();if(!r||r==="unknown"||r==="unavailable"||r==="none")return null;let t=Number(r);return Number.isFinite(t)?t:null}return null}function Fr(a,r){if(!a||typeof a!="object")return[];let t=a[r];if(!Array.isArray(t))return[];let e=[];for(let n of t){if(!n||typeof n!="object")continue;let s=n,l="s"in s?s.s:s.state,o=Lt(l);if(o===null)continue;let c=s.lu??s.lc??s.last_updated??s.last_changed??null,u=Ot(c);u!==null&&e.push({t:u,v:o})}e.sort((n,s)=>n.t-s.t);let i=[];for(let n of e)i.length>0&&i[i.length-1].t===n.t?i[i.length-1]=n:i.push(n);return i}function Nr(a,r){if(!a||typeof a!="object")return[];let t=a[r];if(!Array.isArray(t))return[];let e=[];for(let i of t){if(!i||typeof i!="object")continue;let n=i,s=Ot(n.start??n.end??null);if(s===null)continue;let l=Lt(n.mean),o=Lt(n.state),c=l??o;if(c===null)continue;let u={t:s,v:c},d=Lt(n.min),h=Lt(n.max);d!==null&&h!==null&&(u.min=Math.min(d,c),u.max=Math.max(h,c)),e.push(u)}return e.sort((i,n)=>i.t-n.t),e}function Or(a,r=Ke){if(a.length<=r*2||r<2)return[...a];let t=a[0],e=a[a.length-1],i=a.length-2,n=Math.max(1,r-1),s=i/n,l=[t];for(let o=0;o<n;o++){let c=1+Math.floor(o*s),u=Math.min(a.length-1,1+Math.floor((o+1)*s));if(c>=u)continue;let d=c,h=c;for(let g=c+1;g<u;g++)a[g].v<a[d].v&&(d=g),a[g].v>a[h].v&&(h=g);d===h?l.push(a[d]):d<h?l.push(a[d],a[h]):l.push(a[h],a[d])}return l.push(e),l}function zr(a,r,t){if(!t||r<=a)return[];if(Array.isArray(t.dark_intervals)){let u=[];for(let d of t.dark_intervals){if(!Array.isArray(d)||d.length<2)continue;let h=Ot(d[0]),g=Ot(d[1]);if(h===null||g===null||g<=h)continue;let b=Math.max(h,a),f=Math.min(g,r);f>b&&u.push({startMs:b,endMs:f})}return u.sort((d,h)=>d.startMs-h.startMs),u}let e=t.photoperiod;if(!e)return[];if(e.mode==="continuous_dark"||e.hours_on<=0)return[{startMs:a,endMs:r}];if(e.mode==="continuous_light"||e.hours_on>=24)return[];let i=864e5,n=(e.tz_offset_minutes??0)*6e4,s=(e.lights_on_minutes%1440+1440)%1440*6e4,l=Math.max(0,Math.min(24,e.hours_on))*36e5,o=Math.floor((a+n)/i)*i-n-i,c=[];for(let u=o;u<=r+i;u+=i){let d=u+s,h=d+l,g=d+i,b=Math.max(h,a),f=Math.min(g,r);f>b&&c.push({startMs:b,endMs:f})}return c}function Ur(a,r,t){if(r<=a)return[];let e=[],i=a;for(let n of t){let s=Math.max(n.startMs,a),l=Math.min(n.endMs,r);l<=s||(s>i&&e.push({startMs:i,endMs:s,isDark:!1}),e.push({startMs:s,endMs:l,isDark:!0}),i=Math.max(i,l))}return i<r&&e.push({startMs:i,endMs:r,isDark:!1}),e}function Kr(a,r){for(let t of r)if(a>=t.startMs&&a<=t.endMs)return!0;return!1}function Pa(a){if(!Number.isFinite(a)||a<=0)return 1;let t=10**Math.floor(Math.log10(a)),e=a/t,i=1;return e<=1?i=1:e<=2?i=2:e<=2.5?i=2.5:e<=5?i=5:i=10,i*t}function Hr(a,r,t){let e=[];for(let g of r)e.push(g.v),g.min!==void 0&&e.push(g.min),g.max!==void 0&&e.push(g.max);if(t&&(a==="vpd"&&t.vpd_kpa?e.push(t.vpd_kpa[0],t.vpd_kpa[1]):a==="temp"?e.push(t.day_temp_c[0],t.day_temp_c[1],t.night_temp_c[0],t.night_temp_c[1]):a==="rh"&&e.push(t.rh_pct[0],t.rh_pct[1],t.hard_max_rh_pct)),e.length===0)return a==="vpd"?{min:.4,max:1.8,ticks:[.4,.8,1.2,1.6]}:a==="temp"?{min:18,max:28,ticks:[18,20,22,24,26,28]}:{min:40,max:80,ticks:[40,50,60,70,80]};let i=Math.min(...e),n=Math.max(...e),s=a==="vpd"?.6:a==="temp"?6:20;if(n-i<s){let g=(i+n)/2;i=g-s/2,n=g+s/2}let l=(n-i)*.12;i-=l,n+=l,a==="vpd"?i=Math.max(0,i):a==="rh"&&(i=Math.max(0,i),n=Math.min(100,n));let o=Pa((n-i)/4),c=a==="vpd"||a==="rh"?Math.max(0,Math.floor(i/o)*o):Math.floor(i/o)*o,u=a==="rh"?Math.min(100,Math.ceil(n/o)*o):Math.ceil(n/o)*o,d=[],h=a==="vpd"?2:1;for(let g=c;g<=u+o*.001;g+=o){let b=Number(g.toFixed(h));if((d.length===0||d[d.length-1]!==b)&&d.push(b),d.length>8)break}return{min:d[0]??c,max:d[d.length-1]??u,ticks:d}}function Br(a,r){if(a.length===0)return-1;let t=0,e=a.length-1;for(;t<e;){let i=t+e>>1;a[i].t<r?t=i+1:e=i}if(t>0){let i=Math.abs(a[t-1].t-r),n=Math.abs(a[t].t-r);if(i<=n)return t-1}return t}function Gr(a,r,t,e=!0){if(a===null||!Number.isFinite(a)||!t)return"neutral";let i=null;return r==="vpd"?i=t.vpd_kpa:r==="temp"?i=e?t.day_temp_c:t.night_temp_c:r==="rh"&&(i=t.rh_pct),i?a<i[0]?"below":a>i[1]?"above":"in_range":"neutral"}function Wr(a){if(a&&typeof a=="object"&&a.code==="unknown_command")return!0;let r=B(a).toLowerCase();return r.includes("unknown command")||r.includes("unknown_command")||r.includes("recorder")}function dt(a,r,t){let e=a.toFixed(t);return Nt(r)?e.replace(".",","):e}function re(a,r,t){return a===null||!Number.isFinite(a)?"\u2014":r==="vpd"?`${dt(a,t,2)} kPa`:r==="temp"?`${dt(a,t,1)} \xB0C`:`${dt(a,t,0)} %`}function zt(a,r,t){return r==="vpd"?`${dt(a[0],t,2)}\u2013${dt(a[1],t,2)} kPa`:r==="temp"?`${dt(a[0],t,1)}\u2013${dt(a[1],t,1)} \xB0C`:`${dt(a[0],t,0)}\u2013${dt(a[1],t,0)} %`}function Yr(a,r,t){let e=Nt(t)?"de-DE":"en-GB",i=new Date(a);return r==="7d"?new Intl.DateTimeFormat(e,{weekday:"short",day:"numeric"}).format(i):new Intl.DateTimeFormat(e,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(i)}function qr(a,r,t){let e=Nt(t)?"de-DE":"en-GB",i=new Date(a);return r==="7d"?new Intl.DateTimeFormat(e,{weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hour12:!1}).format(i):new Intl.DateTimeFormat(e,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(i)}var Vr=q`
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
`;var Be=class extends V{constructor(){super();this._hass=null;this._lastMetaKey="";this._lastLiveKey="";this._lastSeriesKey="";this._metaSeq=0;this._seriesSeq=0;this._retryAfterMs=0;this._metricChosenByUser=!1;this._timerId=null;this._config={},this._meta=null,this._metric="vpd",this._range="24h",this._series=[];let t=Date.now();this._windowEndMs=t,this._windowStartMs=t-24*36e5,this._loadingMeta=!1,this._loadingSeries=!1,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null,this._liveTick=0}static{this.styles=[it,Vr]}static{this.properties={_config:{state:!0},_meta:{state:!0},_metric:{state:!0},_range:{state:!0},_series:{state:!0},_windowStartMs:{state:!0},_windowEndMs:{state:!0},_loadingMeta:{state:!0},_loadingSeries:{state:!0},_recorderUnavailable:{state:!0},_error:{state:!0},_hoverIdx:{state:!0},_liveTick:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-climate-chart-card",default_metric:"vpd",default_range:"24h",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._meta?.found&&this._fetchSeries(!0)},jr),_t(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},(this._config.default_metric==="vpd"||this._config.default_metric==="temp"||this._config.default_metric==="rh")&&(this._metric=this._config.default_metric,this._metricChosenByUser=!1),(this._config.default_range==="6h"||this._config.default_range==="24h"||this._config.default_range==="7d")&&(this._range=this._config.default_range),this._lastMetaKey="",this._lastSeriesKey="",this._retryAfterMs=0,this._hoverIdx=null,this._hass&&this._maybeRefreshMeta()}set hass(t){if(this._hass=t,!t)return;let e=this._computeLiveKey();e!==this._lastLiveKey&&(this._lastLiveKey=e,this._liveTick+=1),this._maybeRefreshMeta()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return st(this._hass,this._config.language)}_lbl(t,e){return this._meta?.labels?.[t]??e}_computeMetaKey(){let t=this._resolvedLang(),e=this._config.growbox||"",i=this._config.entity||"",n=this._hass?.states,s=this._meta?.entities?.phase||"",l=this._meta?.entities?.status||i,o=s&&n?n[s]?.state??"":"",c=l&&n?String(n[l]?.attributes?.is_lights_on??""):"";return`${t}|${e}|${i}|${o}|${c}`}_computeLiveKey(){let t=this._hass?.states,e=this._meta?.entities;if(!t||!e)return"";let i=e.vpd?t[e.vpd]?.state??"":"",n=e.temp?t[e.temp]?.state??"":"",s=e.rh?t[e.rh]?.state??"":"";return`${i}|${n}|${s}`}_availableMetrics(){let t=this._meta?.entities,e=[];return t?.vpd&&e.push("vpd"),t?.temp&&e.push("temp"),t?.rh&&e.push("rh"),e}_liveValueFor(t){let e=this._meta?.entities?.[t];if(e&&this._hass?.states?.[e]){let n=Lt(this._hass.states[e]?.state);if(n!==null)return n}let i=this._meta?.live;return i?t==="vpd"?i.vpd_kpa??null:t==="temp"?i.temp_c??null:i.rh_pct??null:null}async _maybeRefreshMeta(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeMetaKey();if(t===this._lastMetaKey&&(this._meta!==null||this._loadingMeta||Date.now()<this._retryAfterMs))return;this._lastMetaKey=t;let e=++this._metaSeq;this._loadingMeta=!0,this._error=null;try{let i={type:"kraut_control/climate_targets",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let n=await this._hass.callWS(i);if(e!==this._metaSeq)return;if(this._meta=n,this._retryAfterMs=0,this._lastMetaKey=this._computeMetaKey(),this._lastLiveKey=this._computeLiveKey(),n.found){let s=this._availableMetrics();s.length>0&&!s.includes(this._metric)?this._metric=s[0]:!this._metricChosenByUser&&!this._config.default_metric&&this._metric==="vpd"&&!n.targets?.vpd_kpa&&s.includes("temp")&&(this._metric="temp"),await this._fetchSeries(!1)}}catch(i){if(e!==this._metaSeq)return;this._error=B(i),this._retryAfterMs=Date.now()+15e3}finally{e===this._metaSeq&&(this._loadingMeta=!1)}}async _fetchSeries(t){if(!this._hass||typeof this._hass.callWS!="function"||!this._meta?.found)return;let e=this._meta.entities?.[this._metric];if(!e){this._series=[];return}let i=`${e}|${this._range}`;if(!t&&i===this._lastSeriesKey&&this._series.length>0)return;this._lastSeriesKey=i;let n=++this._seriesSeq;this._loadingSeries=!0,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null;let s=this._meta.server_now_utc?Ot(this._meta.server_now_utc)??Date.now():Date.now(),l=Math.max(s,Date.now()),o=l-Ir[this._range]*36e5;this._windowStartMs=o,this._windowEndMs=l;try{let c;if(this._range==="7d"){let u=await this._hass.callWS({type:"recorder/statistics_during_period",start_time:new Date(o).toISOString(),end_time:new Date(l).toISOString(),statistic_ids:[e],period:"hour",types:["mean","min","max","state"]});if(n!==this._seriesSeq)return;c=Nr(u,e)}else{let u=await this._hass.callWS({type:"history/history_during_period",start_time:new Date(o).toISOString(),end_time:new Date(l).toISOString(),entity_ids:[e],minimal_response:!0,no_attributes:!0,significant_changes_only:!1});if(n!==this._seriesSeq)return;c=Or(Fr(u,e),Ke)}this._series=c}catch(c){if(n!==this._seriesSeq)return;this._series=[],Wr(c)?this._recorderUnavailable=!0:this._error=B(c)}finally{n===this._seriesSeq&&(this._loadingSeries=!1)}}_selectMetric(t){this._metric!==t&&(this._metric=t,this._metricChosenByUser=!0,this._hoverIdx=null,this._fetchSeries(!1))}_selectRange(t){this._range!==t&&(this._range=t,this._hoverIdx=null,this._fetchSeries(!1))}_effectiveSeries(){let t=[...this._series],e=this._liveValueFor(this._metric);if(e!==null&&t.length>0){let i=t[t.length-1],n=Math.max(this._windowEndMs,i.t);n-i.t>15e3&&t.push({t:n,v:e})}return t}_handlePointer(t,e){if(e.length===0)return;let i=t.currentTarget;if(!i)return;let n=i.getBoundingClientRect();if(n.width<=0)return;let s=Math.max(0,Math.min(1,(t.clientX-n.left)/n.width)),l=this._windowStartMs+s*(this._windowEndMs-this._windowStartMs);this._hoverIdx=Br(e,l)}_handlePlotKeydown(t,e){if(e.length!==0){if(t.key==="Escape"){this._hoverIdx=null;return}t.key==="ArrowLeft"?(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?e.length-1:Math.max(0,this._hoverIdx-1)):t.key==="ArrowRight"&&(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?0:Math.min(e.length-1,this._hoverIdx+1))}}_renderTargetSummary(t){let e=this._meta?.targets;if(!e)return"";let i=this._lbl("target_prefix","Target");if(this._metric==="vpd")return e.vpd_kpa?`${i}: ${zt(e.vpd_kpa,"vpd",t)}`:"";if(this._metric==="rh")return`${i}: ${zt(e.rh_pct,"rh",t)}`;let n=this._lbl("day_short","Day"),s=this._lbl("night_short","Night"),l=zt(e.day_temp_c,"temp",t),o=zt(e.night_temp_c,"temp",t);return l===o?`${i}: ${l}`:`${n} ${l} \xB7 ${s} ${o}`}_renderChart(t){let e=this._meta,i=this._effectiveSeries(),n=He[this._metric];if(this._recorderUnavailable)return p`
        <div class="cc-empty-box" data-state="recorder-unavailable">
          <ha-icon icon="mdi:database-off-outline"></ha-icon>
          <span>
            ${this._lbl("recorder_unavailable","History unavailable \u2014 enable the Home Assistant Recorder integration to display climate charts.")}
          </span>
        </div>
      `;if(this._loadingSeries&&i.length===0)return p`
        <div class="cc-empty-box" data-state="loading">
          <ha-icon icon="mdi:chart-line"></ha-icon>
          <span>${this._lbl("loading","Loading climate history\u2026")}</span>
        </div>
      `;if(i.length===0)return p`
        <div class="cc-empty-box" data-state="empty">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          <span>
            ${this._lbl("no_history","No history data yet \u2014 waiting for Recorder samples.")}
          </span>
        </div>
      `;let s=this._windowStartMs,l=Math.max(this._windowEndMs,i[i.length-1].t),o=Math.max(1,l-s),c=Hr(this._metric,i,e.targets),u=Math.max(1e-4,c.max-c.min),d=w=>Math.max(0,Math.min(ht,(w-s)/o*ht)),h=w=>Math.max(0,Math.min(pt,pt-(w-c.min)/u*pt)),g=zr(s,l,e),b=Ur(s,l,g),f=[],y=e.targets;if(y)if(this._metric==="temp")for(let w of b){let O=w.isDark?y.night_temp_c:y.day_temp_c,W=d(w.startMs),tt=d(w.endMs),I=h(O[1]),Z=h(O[0]);tt>W&&Z>I&&f.push({x:W,w:tt-W,yTop:I,h:Z-I,isNight:w.isDark})}else{let w=this._metric==="vpd"?y.vpd_kpa:y.rh_pct;if(w){let O=h(w[1]),W=h(w[0]);W>O&&f.push({x:0,w:ht,yTop:O,h:W-O,isNight:!1})}}let L=i.map((w,O)=>`${O===0?"M":"L"}${d(w.t).toFixed(1)},${h(w.v).toFixed(1)}`).join(" "),M=d(i[0].t).toFixed(1),R=i[i.length-1],$=d(R.t),S=h(R.v),D=$.toFixed(1),A=`${L} L${D},${pt} L${M},${pt} Z`,F=this._range==="7d"&&i.some(w=>w.min!==void 0&&w.max!==void 0),T="";if(F){let w=i.map((W,tt)=>`${tt===0?"M":"L"}${d(W.t).toFixed(1)},${h(W.max??W.v).toFixed(1)}`),O=[...i].reverse().map(W=>`L${d(W.t).toFixed(1)},${h(W.min??W.v).toFixed(1)}`);T=`${w.join(" ")} ${O.join(" ")} Z`}let G=this._metric==="rh"&&y?y.hard_max_rh_pct:null,Y=G!==null&&G>=c.min&&G<=c.max?h(G):null,K=this._hoverIdx!==null&&this._hoverIdx>=0&&this._hoverIdx<i.length?i[this._hoverIdx]:null,_=K?d(K.t):0,C=K?h(K.v):0,v=K?Kr(K.t,g):!1,E=y?this._metric==="vpd"?y.vpd_kpa:this._metric==="rh"?y.rh_pct:v?y.night_temp_c:y.day_temp_c:null,z=_>ht*.55,N=[],k=5;for(let w=0;w<k;w++){let O=s+o*w/(k-1);N.push(Yr(O,this._range,t))}let j=this._metric==="vpd"?1:0,U=`cc-area-${this._metric}`,H=this._metric==="temp"&&y&&(y.day_temp_c[0]!==y.night_temp_c[0]||y.day_temp_c[1]!==y.night_temp_c[1]);return p`
      <div class="cc-chart-shell" style="--cc-accent:${n}">
        <div class="cc-y-axis" aria-hidden="true">
          ${c.ticks.map(w=>{let O=(c.max-w)/u*100;return p`
              <span class="cc-y-tick" style="top:${O.toFixed(1)}%">
                ${dt(w,t,j)}
              </span>
            `})}
        </div>

        <div
          class="cc-plot-wrap"
          tabindex="0"
          role="img"
          aria-label="${this._lbl(`tab_${this._metric}`,this._metric)} (${this._range})"
          @pointermove=${w=>this._handlePointer(w,i)}
          @pointerdown=${w=>this._handlePointer(w,i)}
          @pointerleave=${()=>{this._hoverIdx=null}}
          @pointercancel=${()=>{this._hoverIdx=null}}
          @keydown=${w=>this._handlePlotKeydown(w,i)}
        >
          <svg
            class="cc-plot-svg"
            viewBox="0 0 ${ht} ${pt}"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id=${U} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color=${n} stop-opacity="0.24" />
                <stop offset="100%" stop-color=${n} stop-opacity="0.01" />
              </linearGradient>
            </defs>

            ${g.map(w=>{let O=d(w.startMs),W=d(w.endMs);return Q`
                <rect
                  class="cc-dark-band"
                  x=${O.toFixed(1)}
                  y="0"
                  width=${Math.max(0,W-O).toFixed(1)}
                  height=${pt}
                  fill="rgba(99, 102, 241, 0.11)"
                />
              `})}

            ${c.ticks.map(w=>{let O=h(w);return Q`
                <line
                  x1="0"
                  y1=${O.toFixed(1)}
                  x2=${ht}
                  y2=${O.toFixed(1)}
                  stroke="rgba(127, 127, 127, 0.22)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `})}

            ${f.map(w=>Q`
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

            ${Y!==null?Q`
                  <line
                    class="cc-hard-max-line"
                    x1="0"
                    y1=${Y.toFixed(1)}
                    x2=${ht}
                    y2=${Y.toFixed(1)}
                    stroke="rgba(239, 68, 68, 0.85)"
                    stroke-width="1.5"
                    stroke-dasharray="5 4"
                    vector-effect="non-scaling-stroke"
                  />
                `:m}

            ${T?Q`
                  <path
                    class="cc-minmax-area"
                    d=${T}
                    fill=${n}
                    fill-opacity="0.18"
                  />
                `:m}

            <path class="cc-area" d=${A} fill="url(#${U})" />
            <path
              class="cc-line"
              d=${L}
              fill="none"
              stroke=${n}
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />

            ${K?Q`
                  <line
                    class="cc-crosshair"
                    x1=${_.toFixed(1)}
                    y1="0"
                    x2=${_.toFixed(1)}
                    y2=${pt}
                    stroke="var(--primary-text-color)"
                    stroke-opacity="0.45"
                    stroke-width="1"
                    stroke-dasharray="3 3"
                    vector-effect="non-scaling-stroke"
                  />
                `:m}
          </svg>

          ${K?p`
                <span
                  class="cc-dot-marker is-hover"
                  style="left:${(_/ht*100).toFixed(2)}%;top:${(C/pt*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
                <div
                  class="cc-tooltip"
                  style=${z?"left: 8px;":"right: 8px;"}
                >
                  <div class="cc-tt-time">
                    <span>${qr(K.t,this._range,t)}</span>
                    <span>
                      ${v?`\u263E ${this._lbl("tooltip_night","Night")}`:`\u2600 ${this._lbl("tooltip_day","Day")}`}
                    </span>
                  </div>
                  <div class="cc-tt-val">
                    ${re(K.v,this._metric,t)}
                  </div>
                  ${K.min!==void 0&&K.max!==void 0?p`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_min_max","Range")}:
                          ${re(K.min,this._metric,t)} –
                          ${re(K.max,this._metric,t)}
                        </div>
                      `:m}
                  ${E?p`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_target","Target")}:
                          ${zt(E,this._metric,t)}
                        </div>
                      `:m}
                </div>
              `:p`
                <span
                  class="cc-dot-marker is-live"
                  style="left:${($/ht*100).toFixed(2)}%;top:${(S/pt*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
              `}
        </div>

        <div class="cc-x-axis" aria-hidden="true">
          ${N.map(w=>p`<span>${w}</span>`)}
        </div>
      </div>

      <div class="cc-legend" style="--cc-accent:${n}">
        ${f.length>0?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${H?this._lbl("legend_day_night_band","Current target band (day / night)"):this._lbl("legend_target_band","Current target band")}
                </span>
              </span>
            `:m}
        ${g.length>0?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${this._lbl("legend_dark_period","Dark period")}</span>
              </span>
            `:m}
        ${Y!==null?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${y?.akf_cap_active?this._lbl("legend_akf_max_rh","Mold / AKF ceiling"):this._lbl("legend_hard_max_rh","Mold ceiling")}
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
      `;let i=this._availableMetrics();if(i.length===0)return p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:thermometer-off"></ha-icon>
            <span>
              ${this._lbl("no_sensors","No canopy climate sensors configured.")}
            </span>
          </div>
        </ha-card>
      `;let n=this._meta.photoperiod?.is_lights_on??!0,s=this._renderTargetSummary(e);return p`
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
          ${i.map(l=>{let o=this._liveValueFor(l),c=Gr(o,l,this._meta?.targets,n),u=this._metric===l,d=this._lbl(`tab_${l}`,l==="vpd"?"Leaf VPD":l==="temp"?"Temp":"RH");return p`
              <button
                type="button"
                role="tab"
                class="cc-tab ${u?"is-active":""}"
                style="--cc-accent:${He[l]}"
                aria-selected=${u?"true":"false"}
                data-metric=${l}
                @click=${()=>this._selectMetric(l)}
              >
                <span class="cc-tab-top">
                  <span
                    class="cc-status-dot is-${c}"
                    title=${this._lbl(`status_${c}`,"")}
                  ></span>
                  <span>${d}</span>
                </span>
                <span class="cc-tab-val">
                  ${re(o,l,e)}
                </span>
              </button>
            `})}
        </div>

        <div class="cc-toolbar">
          <span class="cc-target-summary">${s}</span>
          <div class="cc-ranges" role="group">
            ${["6h","24h","7d"].map(l=>{let o=this._range===l;return p`
                <button
                  type="button"
                  class="cc-range-btn ${o?"is-active":""}"
                  aria-pressed=${o?"true":"false"}
                  data-range=${l}
                  @click=${()=>this._selectRange(l)}
                >
                  ${this._lbl(`range_${l}`,l)}
                </button>
              `})}
          </div>
        </div>

        ${this._renderChart(e)}
        ${this._error?p`<div class="cc-error">${this._error}</div>`:m}
      </ha-card>
    `}};J("kraut-control-climate-chart-card",Be);rt({type:"kraut-control-climate-chart-card",name:"KrautControl Climate History",description:"Interactive Leaf VPD, Temperature, and Humidity trend chart with green target bands and dark-period shading.",preview:!1,documentationURL:"https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md"});var Jr=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],Zr=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],Qr={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function ja(a,r,t=1600){if(!Number.isFinite(a)||!Number.isFinite(r)||a<=0||r<=0)return{width:0,height:0};let e=Math.max(1,Math.round(t)),i=Math.max(a,r);if(i<=e)return{width:Math.round(a),height:Math.round(r)};let n=e/i;return{width:Math.max(1,Math.round(a*n)),height:Math.max(1,Math.round(r*n))}}function Ia(a){let r=[];for(let e=0;e<a.length;e+=32768)r.push(String.fromCharCode(...a.subarray(e,e+32768)));return btoa(r.join(""))}async function Fa(a){if(typeof FileReader<"u")return await new Promise((e,i)=>{let n=new FileReader;n.onload=()=>{typeof n.result=="string"?e(n.result):i(new Error("Could not read image file."))},n.onerror=()=>i(new Error("Could not read image file.")),n.readAsDataURL(a)});let r=await a.arrayBuffer();return`data:${a.type||"image/jpeg"};base64,${Ia(new Uint8Array(r))}`}function Xr(a){let r=/^data:([^;]*);base64,(.*)$/i.exec(a);return r?{mimeType:(r[1]||"image/jpeg").toLowerCase(),base64:r[2]}:{mimeType:"image/jpeg",base64:""}}function Na(a){return new Promise((r,t)=>{let e=new Image;e.onload=()=>r(e),e.onerror=()=>t(new Error("Failed to decode image.")),e.src=a})}async function ti(a,r=1600,t=.84){if(!a||a.size<=0)throw new Error("Image file is empty.");if(a.type&&!a.type.toLowerCase().startsWith("image/"))throw new Error(`Unsupported file type (${a.type}).`);let e=await Fa(a),i=Xr(e);if(!i.base64)throw new Error("Image file could not be encoded.");if(typeof document<"u"&&typeof Image<"u")try{let n=await Na(e),s=n.naturalWidth||n.width,l=n.naturalHeight||n.height,o=ja(s,l,r);if(o.width>0&&o.height>0){let c=document.createElement("canvas");c.width=o.width,c.height=o.height;let u=c.getContext?.("2d");if(u){u.drawImage(n,0,0,o.width,o.height);let d=c.toDataURL("image/jpeg",t),h=Xr(d);if(h.base64&&h.mimeType==="image/jpeg")return{base64:h.base64,previewUrl:d,mimeType:"image/jpeg"}}}}catch{}if(a.size>2097152)throw new Error("Image exceeds the 2 MB upload limit.");return{base64:i.base64,previewUrl:e,mimeType:i.mimeType}}function ue(a){return .61094*Math.exp(17.625*a/(a+243.04))}function x(a,r=".",t=null){let e=Number(a);if(!Number.isFinite(e))return String(a??"");let i;if(t!==null)i=e.toFixed(t);else{let n=Math.round(e*10)/10;i=Number.isInteger(n)?String(n):n.toFixed(1)}return r&&r!=="."?i.replace(".",r):i}function Ge(a,r){return ue(a)*(r/100)*2166.74/(a+273.15)}function Oa(a,r,t){let i=Ge(a,r)*(t+273.15)/2166.74,n=ue(t);return Math.min(100,Math.max(1,i/n*100))}function za(a,r,t){if(a<=0||a<=r)return{tapL:t,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let e=Math.min(1,Math.max(0,r/a)),i=t*e,n=Math.max(0,t-i),s=Math.round(e*100);return{tapL:i,roL:n,tapPct:s,roPct:100-s,noRoNeeded:!1}}function Ut(a,r,t){let e=Math.min(100,Math.max(.1,r)),i=a+t,n=ue(a)*(e/100),s=Math.max(0,ue(i)-n),l=Math.log(e/100)+17.625*a/(243.04+a),o=243.04*l/(17.625-l),c=i-o;return{leafTempC:i,leafVpd:s,dewPointC:o,spreadC:c}}function X(a,r,t){return!Array.isArray(r)||r.length<2||!Number.isFinite(a)?"badge-soft":a>=r[0]&&a<=r[1]?"badge-ok":a>=r[0]-t&&a<=r[1]+t?"badge-warn":"badge-danger"}function ei(a,r,t,e,i,n,s){if(!s||!Array.isArray(r)||r.length<2||!Number.isFinite(a))return null;let l=`${x(r[0],n,e)}\u2013${x(r[1],n,e)} ${t}`.trim();return a<r[0]?{text:i.calc_tent_low.replace("{tent}",s).replace("{band}",l),cls:"badge-warn"}:a>r[1]?{text:i.calc_tent_high.replace("{tent}",s).replace("{band}",l),cls:"badge-warn"}:{text:i.calc_tent_in.replace("{tent}",s).replace("{band}",l),cls:"badge-ok"}}function Ua(a,r){return a<12?{cls:"badge-info",text:r.dli_bands.low}:a<=18?{cls:"badge-info",text:r.dli_bands.seedling}:a<=40?{cls:"badge-ok",text:r.dli_bands.veg}:a<=50?{cls:"badge-ok",text:r.dli_bands.flower}:{cls:"badge-warn",text:r.dli_bands.high}}function Ka(a,r){return a<.4?{cls:"badge-danger",text:r.vpd_bands.low}:a<=.8?{cls:"badge-info",text:r.vpd_bands.seedling}:a<=1.2?{cls:"badge-ok",text:r.vpd_bands.veg}:a<=1.6?{cls:"badge-ok",text:r.vpd_bands.flower}:{cls:"badge-warn",text:r.vpd_bands.high}}function Ha(a,r){return a>=3?{cls:"badge-ok",text:r.mold_safe}:a>=2?{cls:"badge-warn",text:r.mold_watch}:{cls:"badge-danger",text:r.mold_risk}}function Ba(a,r){return a>=75?{text:r.calc_night_risk,cls:"badge-danger"}:a>=62?{text:r.calc_night_watch,cls:"badge-warn"}:{text:r.calc_night_safe,cls:"badge-ok"}}function Ga(a,r){return a>=1?{text:r.calc_intake_dry,cls:"badge-ok"}:a>.2?{text:r.calc_intake_marginal,cls:"badge-warn"}:{text:r.calc_intake_wet,cls:"badge-danger"}}function ri(a,r,t){let e=r.ui,i=r.decimal_sep||".",n=r.number_locale||"en-US",s=a.dliMode==="dli_to_ppfd",l=s?a.targetDli:a.ppfd*a.hours*3600/1e6,o=s?Math.round(a.targetDli*1e6/(a.hours*3600)):a.ppfd,c=Math.round(o/.0185),u=Ut(a.airTemp,a.rh,a.leafOffset),d=Oa(a.airTemp,a.rh,a.nightTemp),h=Ge(a.airTemp,a.rh),g=Ge(a.roomTemp,a.roomRh),b=h-g,f=za(a.tapEc,a.baseEc,a.mixLiters),y=f.noRoNeeded?e.calc_ro_none:e.calc_ro_ratio.replace("{tap}",String(f.tapPct)).replace("{ro}",String(f.roPct)).replace("{ec}",x(a.baseEc,i,2));return{sep:i,numLocale:n,isRev:s,dli:l,effPpfd:o,luxEst:c,luxStr:c.toLocaleString(n),dliState:Ua(l,e),dliTentBadge:ei(l,t?.targets?.dli,"mol/m\xB2/d",0,e,i,t?.name),metrics:u,vpdState:Ka(u.leafVpd,e),moldState:Ha(u.spreadC,e),vpdTentBadge:ei(u.leafVpd,t?.targets?.vpd_kpa,"kPa",2,e,i,t?.name),nightRh:d,tentAh:h,roomAh:g,deltaAh:b,nightState:Ba(d,e),intakeState:Ga(b,e),ppm500:Math.round(a.ecVal*500),ppm640:Math.round(a.ecVal*640),ppm700:Math.round(a.ecVal*700),mix:f,mixNote:y}}function P(a){return String(a??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function ot(a,r){if(!r||!a?.states)return null;let t=a.states[r];if(!t||t.state==="unavailable"||t.state==="unknown")return null;let e=Number(t.state);return Number.isFinite(e)?e:null}function ii(a,r){if(!r||!a?.states)return null;let t=a.states[r];return!t||t.state==="unavailable"||t.state==="unknown"?null:t.state==="on"}function ai(a,r){if(!a)return null;let t=a.entities||{},e=a.snapshot||{},i=ot(r,t.temp)??(Number.isFinite(e.air_temp_c)?Number(e.air_temp_c):null),n=ot(r,t.rh)??(Number.isFinite(e.rh_pct)?Number(e.rh_pct):null),s=ot(r,t.vpd),l=ot(r,t.dp_spread),o=ii(r,t.condensation_risk),c=ot(r,t.dli),u=ot(r,t.ppfd)??(Number.isFinite(e.ppfd)?Number(e.ppfd):null),d=ii(r,t.drying_eq),h=ot(r,t.room_temp)??(Number.isFinite(e.room_temp_c)?Number(e.room_temp_c):null),g=ot(r,t.room_rh)??(Number.isFinite(e.room_rh_pct)?Number(e.room_rh_pct):null),f=(t.status&&r?.states?r.states[t.status]:void 0)?.attributes?.is_lights_on,y=typeof f=="boolean"?f:typeof a.is_lights_on=="boolean"?a.is_lights_on:!0,L=y?Number.isFinite(a.day_leaf_offset_c)?Number(a.day_leaf_offset_c):-1.5:Number.isFinite(a.night_leaf_offset_c)?Number(a.night_leaf_offset_c):0,M=Number.isFinite(e.leaf_offset_c)?Number(e.leaf_offset_c):L,R=l!==null?l:i!==null&&n!==null&&n>0?Ut(i,n,M).spreadC:null,$=(Array.isArray(t.zones)?t.zones:[]).map(D=>({name:D.name,substrate:D.substrate,vwc:ot(r,D.vwc),ec:ot(r,D.ec),ph:ot(r,D.ph),waterTemp:ot(r,D.water_temp)})),S=(Array.isArray(t.jars)?t.jars:[]).map(D=>({name:D.name,rh:ot(r,D.rh),burpThreshold:D.burp_threshold??64}));return{temp:i,rh:n,vpd:s,dpSpread:R,condRisk:o,dli:c,ppfd:u,dryingEq:d,roomTemp:h,roomRh:g,isLightsOn:y,leafOffset:M,hoursOn:a.targets?.hours_on??e.hours_on??null,zones:$,jars:S,tentName:a.name}}function Wa(a){return p`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${a.label}</span>
        <span class="badge ${a.cls}">${a.valStr}</span>
      </div>
      ${a.targetStr?p`<div class="hint">${a.targetStr}</div>`:m}
    </div>
  `}function ni(a,r){return!Array.isArray(r)||r.length<2||!Number.isFinite(a)?"badge-soft":a>r[1]+5?"badge-danger":a>r[1]?"badge-warn":a>=r[0]?"badge-ok":"badge-soft"}function si(a,r,t,e){if(!a||!r)return m;let i=a.targets||{},n=[];if(r.dpSpread!==null){let s=i.dp_spread_c??2.5,l=r.dpSpread>=s?"badge-ok":r.dpSpread>=s-.8?"badge-warn":"badge-danger";n.push({label:t.calc_dp_spread,valStr:`${x(r.dpSpread,e,1)} \xB0C`,cls:l,title:`${t.live_target_prefix}: \u2265 ${x(s,e,1)} \xB0C`})}for(let s of r.zones){if(s.vwc!==null&&n.push({label:`${s.name} \xB7 VWC`,valStr:`${x(s.vwc,e,1)}%`,cls:"badge-soft",title:""}),s.ph!==null){let l=s.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];n.push({label:`${s.name} \xB7 pH`,valStr:x(s.ph,e,2),cls:X(s.ph,l,.3),title:`${t.live_target_prefix}: ${x(l[0],e,1)}\u2013${x(l[1],e,1)}`})}s.ec!==null&&n.push({label:`${s.name} \xB7 EC`,valStr:`${x(s.ec,e,2)} mS/cm`,cls:"badge-soft",title:""}),s.waterTemp!==null&&n.push({label:`${s.name} \xB7 H\u2082O`,valStr:`${x(s.waterTemp,e,1)} \xB0C`,cls:X(s.waterTemp,[18,22],2),title:`${t.live_target_prefix}: 18\u201322 \xB0C`})}a.phase==="drying"&&r.dryingEq!==null&&n.push({label:"60/60",valStr:r.dryingEq?t.live_eq_ready:t.live_eq_pending,cls:r.dryingEq?"badge-ok":"badge-soft",title:""});for(let s of r.jars)if(s.rh!==null){let l=s.rh>=s.burpThreshold?"badge-danger":X(s.rh,[58,62],2),o=s.rh>=s.burpThreshold?t.live_burp_due:t.live_jar_ok;n.push({label:s.name,valStr:`${x(s.rh,e,1)}%`,cls:l,title:o})}return n.length?p`
    <div class="targets-extra-live" data-live-slot="targets-extra">
      <span class="targets-extra-tent">${a.name}:</span>
      ${n.map(s=>p`
          <span class="targets-extra-item" title=${s.title}>
            <span class="targets-extra-label">${s.label}</span>
            <span class="badge ${s.cls}">${s.valStr}</span>
          </span>
        `)}
    </div>
  `:m}function oi(a,r,t,e,i){if(!a||!r)return m;let n=Qr[t]||"light_heat",s=a.targets||{},l=r.isLightsOn===!1&&s.night_temp_c?s.night_temp_c:s.day_temp_c,o=[];if(n==="light_heat")r.temp!==null&&o.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${x(r.temp,i,1)} \xB0C`,targetStr:"",cls:X(r.temp,l,1.5)}),r.vpd!==null&&o.push({label:e.col_vpd,valStr:`${x(r.vpd,i,2)} kPa`,targetStr:"",cls:X(r.vpd,s.vpd_kpa,.2)}),r.ppfd!==null?o.push({label:e.col_ppfd,valStr:`${Math.round(r.ppfd)} \xB5mol`,targetStr:"",cls:X(r.ppfd,s.ppfd,100)}):r.dli!==null&&o.push({label:e.col_dli,valStr:`${x(r.dli,i,1)} mol/m\xB2/d`,targetStr:"",cls:X(r.dli,s.dli,5)});else if(n==="nutrients_vpd"){r.vpd!==null&&o.push({label:e.col_vpd,valStr:`${x(r.vpd,i,2)} kPa`,targetStr:"",cls:X(r.vpd,s.vpd_kpa,.2)});for(let c of r.zones){if(c.ph!==null){let u=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];o.push({label:`${c.name} \xB7 pH`,valStr:x(c.ph,i,2),targetStr:"",cls:X(c.ph,u,.3)})}c.ec!==null&&o.push({label:`${c.name} \xB7 EC`,valStr:`${x(c.ec,i,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(n==="mold"){if(r.rh!==null){let c=Number.isFinite(s.max_rh_pct)&&r.rh>Number(s.max_rh_pct)?"badge-danger":X(r.rh,s.rh_pct,5);o.push({label:e.col_rh,valStr:`${x(r.rh,i,0)}%`,targetStr:"",cls:c})}if(r.dpSpread!==null){let c=s.dp_spread_c??2.5;o.push({label:e.calc_dp_spread,valStr:`${x(r.dpSpread,i,1)} \xB0C`,targetStr:"",cls:r.dpSpread>=c?"badge-ok":"badge-danger"})}r.condRisk!==null&&o.push({label:"Dew / Mold",valStr:r.condRisk?e.condensation_on:e.condensation_off,targetStr:"",cls:r.condRisk?"badge-danger":"badge-ok"})}else if(n==="roots"){for(let c of r.zones)c.vwc!==null&&o.push({label:`${c.name} \xB7 VWC`,valStr:`${x(c.vwc,i,1)}%`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&o.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${x(c.waterTemp,i,1)} \xB0C`,targetStr:"",cls:X(c.waterTemp,[18,22],2)});!o.length&&r.temp!==null&&o.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${x(r.temp,i,1)} \xB0C`,targetStr:"",cls:X(r.temp,l,1.5)})}else n==="pests"&&(r.temp!==null&&o.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${x(r.temp,i,1)} \xB0C`,targetStr:"",cls:X(r.temp,l,1.5)}),r.rh!==null&&o.push({label:e.col_rh,valStr:`${x(r.rh,i,0)}%`,targetStr:"",cls:X(r.rh,s.rh_pct,5)}));return o.length?p`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${e.live_diag_title.replace("{tent}",a.name)}
      </div>
      <div class="live-grid">${o.map(Wa)}</div>
    </div>
  `:m}var li=q`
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
`;var ci={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},ge=a=>(...r)=>({_$litDirective$:a,values:r}),he=class{constructor(r){}get _$AU(){return this._$AM._$AU}_$AT(r,t,e){this._$Ct=r,this._$AM=t,this._$Ci=e}_$AS(r,t){return this.update(r,t)}update(r,t){return this.render(...t)}};var At=class extends he{constructor(r){if(super(r),this.it=m,r.type!==ci.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(r){if(r===m||r==null)return this._t=void 0,this.it=r;if(r===ft)return r;if(typeof r!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(r===this.it)return this._t;this.it=r;let t=[r];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}};At.directiveName="unsafeHTML",At.resultType=1;var bt=ge(At);var Ya=/^https?:\/\/[^\s<>"']+$/i;function Et(a){let r=P(a),t=[],e=s=>{let l=t.length;return t.push(s),`\0TOK${l}\0`},n=r.replace(/`([^`\n]+)`/g,(s,l)=>e(`<code>${l}</code>`)).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(s,l,o)=>{let c=o.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");if(!Ya.test(c))return l;let u=P(c),d=l.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/__([^_\n]+)__/g,"<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");return e(`<a href="${u}" target="_blank" rel="noopener noreferrer">${d}</a>`)});n=n.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),n=n.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),n=n.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");for(let s=0;s<2;s+=1)n=n.replace(/\u0000TOK(\d+)\u0000/g,(l,o)=>{let c=Number(o);return t[c]??""});return n}function We(a){return a.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(t=>t.trim())}function di(a){let r=We(a);return r.length>=2&&r.every(t=>/^:?-{3,}:?$/.test(t))}function pi(a){let r=String(a||"").replace(/\r\n?/g,`
`).trim();if(!r)return"";let t=r.split(`
`),e=[],i=0;for(;i<t.length;){let n=t[i],s=n.trim();if(!s){i+=1;continue}if(/^```/.test(s)){let c=[];for(i+=1;i<t.length&&!/^```/.test(t[i].trim());)c.push(t[i]),i+=1;i<t.length&&(i+=1),e.push(`<pre class="ai-md-code"><code>${P(c.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(s)){e.push("<hr>"),i+=1;continue}let l=/^(#{1,6})\s+(.+?)\s*#*$/.exec(s);if(l){let u=l[1].length<=2?"h3":"h4";e.push(`<${u}>${Et(l[2])}</${u}>`),i+=1;continue}if(s.includes("|")&&i+1<t.length&&di(t[i+1])){let c=We(n);i+=2;let u=[];for(;i<t.length&&t[i].trim()!==""&&t[i].includes("|");)u.push(We(t[i])),i+=1;let d=`<thead><tr>${c.map(g=>`<th>${Et(g)}</th>`).join("")}</tr></thead>`,h=u.length?`<tbody>${u.map(g=>`<tr>${c.map((b,f)=>`<td>${Et(g[f]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";e.push(`<div class="ai-md-table-wrap"><table>${d}${h}</table></div>`);continue}if(/^>\s?/.test(s)){let c=[];for(;i<t.length&&/^>\s?/.test(t[i].trim());)c.push(t[i].trim().replace(/^>\s?/,"")),i+=1;e.push(`<blockquote>${c.map(u=>Et(u)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(s)){let c=[];for(;i<t.length&&/^[-*•]\s+/.test(t[i].trim());)c.push(`<li>${Et(t[i].trim().replace(/^[-*•]\s+/,""))}</li>`),i+=1;e.push(`<ul>${c.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(s)){let c=[];for(;i<t.length&&/^\d+[.)]\s+/.test(t[i].trim());)c.push(`<li>${Et(t[i].trim().replace(/^\d+[.)]\s+/,""))}</li>`),i+=1;e.push(`<ol>${c.join("")}</ol>`);continue}let o=[];for(;i<t.length&&t[i].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(t[i].trim())&&!(t[i].includes("|")&&i+1<t.length&&di(t[i+1]));)o.push(Et(t[i].trim())),i+=1;o.length&&e.push(`<p>${o.join("<br>")}</p>`)}return e.join(`
`)}var qa=["live_climate","statistics","hardware"];function Va(a){return Array.isArray(a.ai_sections)&&a.ai_sections.length>0?a.ai_sections:[...qa]}function Ja(a,r){if(r.selectedSections===null)return[...a];let t=new Set(r.selectedSections);return a.filter(e=>t.has(e))}function Ye(a,r){let t=r.ai_prompts?.symptom_text;return t?t.replace("{cause}",a.cause).replace("{symptom}",a.label):`${a.cause} (${a.label})`}function Za(a,r,t,e,i){let n=i.ai_prompts;if(!n)return[];let s=[];return n.overall_label&&n.overall_text&&s.push({id:"overall",label:n.overall_label,text:n.overall_text}),n.climate_label&&n.climate_text&&s.push({id:"climate",label:n.climate_label,text:n.climate_text}),(t.includes("camera")||r.photos.length>0)&&n.leaf_photo_label&&n.leaf_photo_text&&s.push({id:"leaf_photo",label:n.leaf_photo_label,text:n.leaf_photo_text}),a.phase==="drying"||a.phase==="curing"?n.drying_label&&n.drying_text&&s.push({id:"drying",label:n.drying_label,text:n.drying_text}):n.phase_label&&n.phase_text&&s.push({id:"phase",label:n.phase_label,text:n.phase_text}),t.includes("energy")&&n.energy_label&&n.energy_text&&s.push({id:"energy",label:n.energy_label,text:n.energy_text}),e&&n.symptom_label&&n.symptom_text&&e.cause&&s.push({id:`symptom_${e.id}`,label:n.symptom_label.replace("{cause}",e.cause),text:Ye(e,i)}),s}function ui({loc:a,activeCtx:r,aiState:t,activeSymptom:e,callbacks:i}){let n=a.ui;if(!r||!r.ai_task_entity||!r.entities?.status||!t){let g=r?.name||"Growbox",b=(n.ai_setup_hint||"Configure an AI Task entity in KrautControl options to enable the read-only AI Grow Check for {tent}.").replace("{tent}",g);return p`
      <div class="section-block">
        <div class="panel-card ai-panel">
          <div class="ai-panel-head">
            <div class="panel-title" style="margin-bottom: 0;">✨ ${n.ai_title}</div>
            <span class="badge badge-soft">${n.ai_readonly_badge||"Read-Only"}</span>
          </div>
          <p class="result-text">${b}</p>
        </div>
      </div>
    `}let s=Va(r),l=Ja(s,t),o=new Set(l),c=Za(r,t,s,e,n),u=l.length===s.length?(n.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(s.length)):(n.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(l.length)).replace("{total}",String(s.length)),d=t.photos.length>=3,h=m;if(t.error)h=p`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${n.ai_error} ${t.error}
      </p>
    `;else if(t.result){let g=t.result.camera_attached?n.ai_cam_yes:t.result.camera_skipped_reason==="dark_period_guard"?n.ai_cam_dark:t.result.camera_skipped_reason==="disabled"&&n.ai_cam_disabled||n.ai_cam_no,b=Number(t.result.user_photos_attached||0),f=pi(t.result.analysis||"");h=p`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${r.name}</span>
          <span class="badge ${t.result.camera_attached?"badge-ok":"badge-soft"}">
            ${g}
          </span>
          ${b>0?p`
                <span class="badge badge-ok">
                  📷
                  ${(n.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(b))}
                </span>
              `:m}
        </div>
        <div class="ai-md">${bt(f)}</div>
      </div>
    `}return p`
    <div class="section-block">
      <div class="panel-card ai-panel">
        <div class="ai-panel-head">
          <div class="panel-title" style="margin-bottom: 0;">
            ✨ ${n.ai_title} · ${r.name}
          </div>
          <span class="badge badge-soft">${n.ai_readonly_badge||"Read-Only"}</span>
        </div>
        ${c.length>0?p`
              <div class="ai-chips-row">
                ${c.map(g=>p`
                    <button
                      type="button"
                      class="ai-chip ${t.focus.trim()===g.text.trim()?"active":""}"
                      data-ai-chip=${g.id}
                      @click=${()=>i.onSelectAiPrompt(g.text)}
                    >
                      ${g.label}
                    </button>
                  `)}
              </div>
            `:m}
        <form
          class="ai-input-row"
          id="form-ai-check"
          @submit=${g=>{g.preventDefault(),i.onRunAiCheck()}}
        >
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label=${n.ai_focus_placeholder}
            placeholder=${n.ai_focus_placeholder}
            .value=${t.focus}
            @input=${g=>{let b=g.target;b&&i.onAiFocusInput(b.value)}}
          />
          <button
            type="submit"
            class="pill active"
            id="btn-run-ai"
            ?disabled=${t.busy}
          >
            ${t.busy?n.ai_running:n.ai_run_btn}
          </button>
        </form>
        <div class="ai-toolbar-row">
          <details class="ai-sources-dropdown" id="ai-sources-dropdown">
            <summary
              class="ai-tool-btn"
              aria-label=${n.ai_sources_title||"Context data sources"}
            >
              <span>${u}</span>
              <span aria-hidden="true">▾</span>
            </summary>
            <div class="ai-sources-menu">
              <div class="ai-sources-menu-title">
                ${n.ai_sources_title||"Context data sources"}
              </div>
              ${s.map(g=>{let b=n.ai_sources?.[g]||g;return p`
                  <label class="ai-source-option">
                    <input
                      type="checkbox"
                      data-ai-section=${g}
                      .checked=${o.has(g)}
                      @change=${()=>i.onToggleAiSection(g)}
                    />
                    <span>${b}</span>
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
            @change=${g=>{let b=g.target;b?.files&&b.files.length>0&&(i.onAddAiPhotos(b.files),b.value="")}}
          />
          <button
            type="button"
            class="ai-tool-btn"
            id="btn-ai-photo"
            title=${n.ai_photo_btn_title||""}
            ?disabled=${d||t.busy}
            @click=${g=>{g.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
          >
            📷 ${n.ai_photo_btn||"Photo"}${t.photos.length>0?` (${t.photos.length}/${3})`:""}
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
                        aria-label=${n.ai_photo_remove||"Remove photo"}
                        @click=${()=>i.onRemoveAiPhoto(g.id)}
                      >
                        ×
                      </button>
                    </div>
                  `)}
              </div>
            `:m}
        ${h}
      </div>
    </div>
  `}var hi=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function qe(a){return hi[a%hi.length]}function vt(a,r,t){return Math.min(t,Math.max(r,a))}function Qa(a){let r=String(a||"").split("/")[0].split("(")[0].trim();return r.length>13?`${r.slice(0,12)}\u2026`:r}function gi({phases:a,metric:r="vpd",lang:t="en",sep:e=".",activePhase:i=null,activeEntries:n=null,live:s=null,liveEntries:l=null,t:o={}}){let c=Array.isArray(a)?a:[];if(c.length===0)return"";let u=640,d=204,h=44,g=16,b=16,f=40,y=u-h-g,L=d-b-f,M=y/c.length,R={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},$=R[r]||R.vpd,S=k=>h+M*(k+.5),D=k=>b+L*(1-(vt(k,$.min,$.max)-$.min)/($.max-$.min)),A=$.ticks.map(k=>{let j=D(k).toFixed(1);return`
        <line x1="${h}" y1="${j}" x2="${u-g}" y2="${j}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${h-6}" y="${(Number(j)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${P(x(k,e,r==="vpd"?1:0))}</text>
      `}).join(""),F=new Set;if(Array.isArray(n)&&n.length>0)for(let k of n)k?.phase&&F.add(k.phase);else i&&F.add(i);let T=c.map((k,j)=>{if(!F.has(k.phase))return"";let U=(h+M*j+2).toFixed(1),H=Math.max(4,M-4).toFixed(1);return`<rect x="${U}" y="${b}" width="${H}" height="${L}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),G=(k,j,U,H=0,w=10)=>{let O=[],W=[];for(let I=0;I<c.length;I++){let Z=k(c[I]);if(!Array.isArray(Z)||Z.length<2)continue;let at=S(I)+H,kt=D(Z[1]),St=D(Z[0]);O.push({x:at,yHi:kt,yLo:St});let qt=Math.max(3,St-kt),na=`${c[I].names?.[t]||c[I].names?.en||c[I].phase}: ${x(Z[0],e,$.dec)}\u2013${x(Z[1],e,$.dec)} ${$.unit}`;W.push(`<rect x="${(at-w/2).toFixed(1)}" y="${kt.toFixed(1)}" width="${w}" height="${qt.toFixed(1)}" rx="3" fill="${j}" stroke="${U}" stroke-width="1.2"><title>${P(na)}</title></rect>`)}let tt="";if(O.length>=2){let I=O.map(at=>`${at.x.toFixed(1)},${at.yHi.toFixed(1)}`).join(" "),Z=[...O].reverse().map(at=>`${at.x.toFixed(1)},${at.yLo.toFixed(1)}`).join(" ");tt=`<polygon points="${I} ${Z}" fill="${j}" fill-opacity="0.28" />`}return`${tt}${W.join("")}`},Y="",K=[];if(r==="temp")Y+=G(k=>k.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),Y+=G(k=>k.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),K=[{color:"rgba(255, 152, 0, 0.85)",label:o.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:o.chart_night_temp||"Night \xB0C"}];else if(r==="rh"){Y+=G(j=>j.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let k=c.map((j,U)=>Number.isFinite(j.hard_max_rh_pct)?`${S(U).toFixed(1)},${D(j.hard_max_rh_pct).toFixed(1)}`:null).filter(j=>!!j);k.length>=2&&(Y+=`<polyline points="${k.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),K=[{color:"rgba(33, 150, 243, 0.85)",label:o.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:o.chart_rh_cap||"Max RH cap",dashed:!0}]}else r==="dli"?(Y+=G(k=>k.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),K=[{color:"rgba(230, 162, 0, 0.92)",label:o.chart_target_band||"Target band"}]):(Y+=G(k=>k.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),K=[{color:"rgba(76, 175, 80, 0.88)",label:o.chart_target_band||"Target band"}]);let _="",C=[];if(Array.isArray(l)&&l.length>0)l.forEach((k,j)=>{let U=k?.phase?c.findIndex(w=>w.phase===k.phase):-1,H=k?.live?.[$.key];U>=0&&typeof H=="number"&&Number.isFinite(H)&&C.push({name:k.name||o.chart_live_marker||"Live",phaseIdx:U,val:H,color:qe(j)})});else{let k=i?c.findIndex(U=>U.phase===i):-1,j=s?.[$.key];k>=0&&typeof j=="number"&&Number.isFinite(j)&&C.push({name:s?.tentName||o.chart_live_marker||"Live",phaseIdx:k,val:j,color:qe(0)})}let v=new Map;for(let k of C){let j=v.get(k.phaseIdx)||[];j.push(k),v.set(k.phaseIdx,j)}for(let k of v.values()){let j=Math.min(16,(M-10)/Math.max(1,k.length));k.forEach((U,H)=>{let w=(H-(k.length-1)/2)*j,O=S(U.phaseIdx)+w,W=D(U.val),tt=`${x(U.val,e,$.dec)} ${$.unit}`,Z=W<b+22||k.length>1&&H%2===1?Math.min(b+L-4,W+16):Math.max(b+10,W-10);_+=`
        <g>
          <title>${P(U.name)}: ${P(tt)}</title>
          <circle cx="${O.toFixed(1)}" cy="${W.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${U.color}" stroke-width="2.5" />
          <circle cx="${O.toFixed(1)}" cy="${W.toFixed(1)}" r="2.6" fill="${U.color}" />
          <text x="${O.toFixed(1)}" y="${Z.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(tt)}</text>
        </g>
      `,K.push({color:U.color,label:U.name,dot:!0})})}let E=c.map((k,j)=>{let U=k.names?.[t]||k.names?.en||k.phase,H=Qa(U),w=F.has(k.phase);return`<text x="${S(j).toFixed(1)}" y="${d-22}" text-anchor="middle" font-size="10" font-weight="${w?"700":"500"}" fill="${w?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${P(U)}</title>${P(H)}</text>`}).join(""),z=K.map(k=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${k.dot?"chart-swatch-dot":""} ${k.dashed?"chart-swatch-dashed":""}" style="--swatch: ${k.color};"></span>
          ${P(k.label)}
        </span>
      `).join(""),N=`${o.chart_phase_title||"Phase targets"} (${$.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${u} ${d}" role="img" aria-label="${P(N)}">
        ${A}
        ${T}
        ${Y}
        ${_}
        ${E}
        <text x="${h}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${P($.unit)}</text>
      </svg>
      <div class="chart-legend">${z}</div>
    </div>
  `}function mi({airTemp:a,rh:r,leafOffset:t,sep:e=".",live:i=null,tentName:n=null,t:s={}}){let D=12.363636363636363,A=(I,Z)=>I<.4||Z<2?"rgba(244, 67, 54, 0.34)":I<=.8?"rgba(33, 150, 243, 0.32)":I<=1.2?"rgba(76, 175, 80, 0.36)":I<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",F="";for(let I=0;I<11;I++){let Z=85-(I+.5)*5;for(let at=0;at<10;at++){let kt=14+(at+.5)*2,St=Ut(kt,Z,t),qt=(36+at*31.4).toFixed(1),Dt=(12+I*D).toFixed(1);F+=`<rect x="${qt}" y="${Dt}" width="${(31.4+.4).toFixed(1)}" height="${(D+.4).toFixed(1)}" fill="${A(St.leafVpd,St.spreadC)}" />`}}let T=I=>36+(vt(I,14,34)-14)/20*314,G=I=>12+(1-(vt(I,30,85)-30)/55)*136,Y=[14,18,22,26,30,34].map(I=>`<text x="${T(I).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${I}\xB0</text>`).join(""),K=[30,50,70,85].map(I=>`<text x="31" y="${(G(I)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${I}%</text>`).join(""),_=n||s.chart_live_marker||"Live",C="",v=i?.temp,E=i?.rh,z=typeof v=="number"&&Number.isFinite(v)&&typeof E=="number"&&Number.isFinite(E);if(z){let I=T(v).toFixed(1),Z=G(E).toFixed(1);C=`<circle cx="${I}" cy="${Z}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${P(_)}: ${P(x(v,e,1))} \xB0C / ${P(x(E,e,0))}%</title></circle>`}let N=T(a),k=G(r),j=Ut(a,r,t),U=`${x(j.leafVpd,e,2)} kPa`,H=54,w=N+8+H>350?N-8-H:N+8,O=vt(k-9,14,130),tt=[{color:"rgba(244, 67, 54, 0.55)",label:s.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:s.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:s.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:s.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:s.chart_vpd_high||">1.6"},...z?[{color:"var(--primary-color, #03a9f4)",label:_,dot:!0}]:[]].map(I=>`<span class="chart-legend-item"><span class="chart-swatch ${I.dot?"chart-swatch-dot":""}" style="--swatch: ${I.color};"></span>${P(I.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${P(s.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${F}
        <line x1="${N.toFixed(1)}" y1="12" x2="${N.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${k.toFixed(1)}" x2="350" y2="${k.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${C}
        <circle cx="${N.toFixed(1)}" cy="${k.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${w.toFixed(1)}" y="${O.toFixed(1)}" width="${H}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(w+H/2).toFixed(1)}" y="${(O+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(U)}</text>
        ${Y}
        ${K}
      </svg>
      <div class="chart-legend">${tt}</div>
    </div>
  `}function fi({dli:a,targetBand:r=null,liveDli:t=null,tentName:e=null,sep:i=".",t:n={}}){let b=F=>10+vt(F,0,60)/60*340,f=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],y=f.map(F=>{let T=b(F.from),G=b(F.to)-T;return`<rect x="${T.toFixed(1)}" y="24" width="${G.toFixed(1)}" height="16" fill="${F.color}" />`}).join(""),L="";if(Array.isArray(r)&&r.length>=2){let F=b(r[0]),T=b(r[1]);L=`<rect x="${F.toFixed(1)}" y="22" width="${Math.max(4,T-F).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let M=e||n.chart_live_marker||"Live",R="",$=typeof t=="number"&&Number.isFinite(t);$&&(R=`<circle cx="${b(t).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${P(M)}: ${P(x(t,i,1))} mol/m\xB2/d</title></circle>`);let S=b(a),D=`${x(a,i,1)} mol/m\xB2/d`,A=$?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${P(M)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${P(n.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${y}</g>
        ${f.map(F=>`<text x="${((b(F.from)+b(F.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${F.label}</text>`).join("")}
        ${L}
        ${R}
        <line x1="${S.toFixed(1)}" y1="19" x2="${S.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${S.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${vt(S,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${P(D)}</text>
      </svg>
      ${A}
    </div>
  `}function _i({dayRh:a,nightRh:r,tentAh:t,roomAh:e,sep:i=".",t:n={}}){let d=D=>82-vt(D,0,100)/100*64,h=r>=75?"rgba(244, 67, 54, 0.72)":r>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",g=d(70),b=Math.max(20,t*1.15,e*1.15),f=D=>82-vt(D,0,b)/b*64,y=t-e,L=y>=1?"rgba(76, 175, 80, 0.72)":y>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",M=Math.max(2,82-d(a)),R=Math.max(2,82-d(r)),$=Math.max(2,82-f(t)),S=Math.max(2,82-f(e));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${P(n.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${P(n.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${g.toFixed(1)}" x2="164" y2="${g.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(g-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${d(a).toFixed(1)}" width="36" height="${M.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(d(a)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(a,i,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(n.chart_day_short||"Day")}</text>
        <rect x="98" y="${d(r).toFixed(1)}" width="36" height="${R.toFixed(1)}" rx="4" fill="${h}" />
        <text x="116" y="${(d(r)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(r,i,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(n.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${P(n.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${f(t).toFixed(1)}" width="36" height="${$.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(f(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(t,i,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(n.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${f(e).toFixed(1)}" width="36" height="${S.toFixed(1)}" rx="4" fill="${L}" />
        <text x="296" y="${(f(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(e,i,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(n.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function bi({substrates:a,lang:r="en",sep:t=".",activeSub:e=null,activeEntries:i=null,liveZones:n=null,t:s={}}){let l=Array.isArray(a)?a:[];if(l.length===0)return"";let o=640,c=30,u=152,d=20,h=14,g=24,b=h+l.length*c+g,f=o-u-d,y=T=>u+vt(T,0,100)/100*f,L=new Set;if(Array.isArray(i)&&i.length>0){for(let T of i)if(Array.isArray(T?.substrates))for(let G of T.substrates)L.add(G)}else e&&L.add(e);let M=Array.isArray(n)?n:[],R=[0,25,50,75,100].map(T=>{let G=y(T).toFixed(1);return`
        <line x1="${G}" y1="${h}" x2="${G}" y2="${b-g}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${G}" y="${b-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${T}%</text>
      `}).join(""),$=[],S=0,D=l.map((T,G)=>{let Y=h+G*c,K=L.has(T.substrate),_=T.names?.[r]||T.names?.en||T.substrate,C=Array.isArray(T.veg_vwc_pct)?T.veg_vwc_pct:[0,0],v=Array.isArray(T.flower_vwc_pct)?T.flower_vwc_pct:[0,0],E=y(C[0]),z=Math.max(4,y(C[1])-E),N=y(v[0]),k=Math.max(4,y(v[1])-N),j=M.filter(H=>H.substrate===T.substrate&&typeof H.vwc=="number"&&Number.isFinite(H.vwc)),U=j.map((H,w)=>{let O=qe(S++),W=H.label||H.name||s.chart_live_marker||"Live";$.push({color:O,label:W,dot:!0});let tt=y(H.vwc).toFixed(1),I=j.length>1?(w-(j.length-1)/2)*5:0,Z=(Y+c/2+I).toFixed(1);return`<circle cx="${tt}" cy="${Z}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${O}" stroke-width="2.2"><title>${P(W)}: ${P(x(H.vwc,t,1))}% VWC</title></circle>`}).join("");return`
        ${K?`<rect x="2" y="${Y+2}" width="${o-4}" height="${c-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${u-8}" y="${Y+18}" text-anchor="end" font-size="10.5" font-weight="${K?"700":"500"}" fill="${K?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${P(_)}</text>
        <rect x="${E.toFixed(1)}" y="${Y+6}" width="${z.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${P(s.chart_vwc_veg||"Veg VWC")}: ${P(x(C[0],t))}\u2013${P(x(C[1],t))}%</title></rect>
        <rect x="${N.toFixed(1)}" y="${Y+16}" width="${k.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${P(s.chart_vwc_flower||"Flower VWC")}: ${P(x(v[0],t))}\u2013${P(x(v[1],t))}%</title></rect>
        ${U}
      `}).join(""),F=[{color:"rgba(76, 175, 80, 0.72)",label:s.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:s.chart_vwc_flower||"Flower VWC"},...$].map(T=>`<span class="chart-legend-item"><span class="chart-swatch ${T.dot?"chart-swatch-dot":""}" style="--swatch: ${T.color};"></span>${P(T.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${o} ${b}" role="img" aria-label="${P(s.chart_vwc_title||"Substrate VWC corridors")}">
        ${R}
        ${D}
      </svg>
      <div class="chart-legend">${F}</div>
    </div>
  `}var Ve=["dli","vpd","night","ec"];function vi({loc:a,calcKind:r,inputs:t,activeCtx:e,hasLive:i,calcDirty:n,live:s,callbacks:l}){let o=a.ui,c=ri(t,a,e),{sep:u,isRev:d,metrics:h,mix:g}=c,b=e?.name||null,f=Ve.includes(r)?r:"dli",y=$=>S=>{let D=S.target;if(!D)return;let A=Number(D.value);Number.isFinite(A)&&l.onSliderInput($,A)},L=e?.name?` (${e.name})`:"",M=[{key:"dli",label:o.calc_tabs?.dli||"\u2600\uFE0F PPFD \u2194 DLI"},{key:"vpd",label:o.calc_tabs?.vpd||"\u{1F321}\uFE0F Leaf VPD & Dew Point"},{key:"night",label:o.calc_tabs?.night||"\u{1F319} Night-Spike & Intake"},{key:"ec",label:o.calc_tabs?.ec||"\u{1F4A7} EC / PPM & RO Mix"}],R;if(f==="dli"){let $=fi({dli:c.dli,targetBand:e?.targets?.dli,liveDli:s?.dli,tentName:b,sep:u,t:o});R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="dli">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${o.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${d?"":"active"}"
              aria-pressed=${d?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>l.onSelectDliMode("ppfd_to_dli")}
            >
              ${o.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${d?"active":""}"
              aria-pressed=${d?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>l.onSelectDliMode("dli_to_ppfd")}
            >
              ${o.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="preset-row">
              ${[12,18,20].map(S=>{let D=S===12?o.calc_preset_12:S===18?o.calc_preset_18:o.calc_preset_20;return p`
                  <button
                    type="button"
                    class="mini-btn ${t.hours===S?"active":""}"
                    aria-pressed=${t.hours===S?"true":"false"}
                    data-hours=${S}
                    @click=${()=>l.onSelectHoursPreset(S)}
                  >
                    ${D}
                  </button>
                `})}
            </div>
            ${d?p`
                  <label class="slider-row" for="in-target-dli">
                    <span>${o.calc_target_dli}</span>
                    <strong id="out-target-dli">
                      ${x(t.targetDli,u,0)} mol/m²/d
                    </strong>
                  </label>
                  <input
                    id="in-target-dli"
                    type="range"
                    min="10"
                    max="60"
                    step="1"
                    .value=${String(t.targetDli)}
                    @input=${y("targetDli")}
                  />
                `:p`
                  <label class="slider-row" for="in-ppfd">
                    <span>${o.calc_ppfd}</span>
                    <strong id="out-ppfd">${t.ppfd}</strong>
                  </label>
                  <input
                    id="in-ppfd"
                    type="range"
                    min="100"
                    max="1400"
                    step="10"
                    .value=${String(t.ppfd)}
                    @input=${y("ppfd")}
                  />
                `}
            <label class="slider-row" for="in-hours">
              <span>${o.calc_hours}</span>
              <strong id="out-hours">${x(t.hours,u)} h</strong>
            </label>
            <input
              id="in-hours"
              type="range"
              min="6"
              max="24"
              step="1"
              .value=${String(t.hours)}
              @input=${y("hours")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${d?o.calc_req_ppfd:o.calc_dli_out}</div>
                <div class="metric-value" id="out-dli">
                  ${d?p`${c.effPpfd} <small>µmol/m²/s</small>`:p`${x(c.dli,u,1)} <small>mol/m²/d</small>`}
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_lux_est}</div>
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
          <div class="calc-visual" data-chart-slot="dli">${bt($)}</div>
        </div>
      </div>
    `}else if(f==="vpd"){let $=mi({airTemp:t.airTemp,rh:t.rh,leafOffset:t.leafOffset,sep:u,live:s,tentName:b,t:o});R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="vpd">
        <div class="panel-title">${o.calc_vpd_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-air-temp">
              <span>${o.calc_air_temp}</span>
              <strong id="out-air-temp">${x(t.airTemp,u,1)} °C</strong>
            </label>
            <input
              id="in-air-temp"
              type="range"
              min="14"
              max="34"
              step="0.5"
              .value=${String(t.airTemp)}
              @input=${y("airTemp")}
            />
            <label class="slider-row" for="in-rh">
              <span>${o.calc_rh}</span>
              <strong id="out-rh">${t.rh}%</strong>
            </label>
            <input
              id="in-rh"
              type="range"
              min="30"
              max="85"
              step="1"
              .value=${String(t.rh)}
              @input=${y("rh")}
            />
            <label class="slider-row" for="in-leaf-offset">
              <span>${o.calc_leaf_offset}</span>
              <strong id="out-leaf-offset">
                ${t.leafOffset>0?"+":""}${x(t.leafOffset,u,1)} °C
              </strong>
            </label>
            <input
              id="in-leaf-offset"
              type="range"
              min="-3"
              max="1"
              step="0.5"
              .value=${String(t.leafOffset)}
              @input=${y("leafOffset")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${o.calc_leaf_vpd}</div>
                <div class="metric-value" id="out-vpd">
                  ${x(h.leafVpd,u,2)} <small>kPa</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_leaf_temp}</div>
                <div class="metric-value" id="out-leaf-temp">
                  ${x(h.leafTempC,u,1)} <small>°C</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_dew_point}</div>
                <div class="metric-value" id="out-dp">
                  ${x(h.dewPointC,u,1)} <small>°C</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_dp_spread}</div>
                <div class="metric-value" id="out-spread">
                  ${x(h.spreadC,u,1)} <small>°C</small>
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
          <div class="calc-visual" data-chart-slot="vpd">${bt($)}</div>
        </div>
      </div>
    `}else if(f==="night"){let $=_i({dayRh:t.rh,nightRh:c.nightRh,tentAh:c.tentAh,roomAh:c.roomAh,sep:u,t:o});R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="night">
        <div class="panel-title">${o.calc_night_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-night-temp">
              <span>${o.calc_night_temp}</span>
              <strong id="out-night-temp">${x(t.nightTemp,u,1)} °C</strong>
            </label>
            <input
              id="in-night-temp"
              type="range"
              min="14"
              max="26"
              step="0.5"
              .value=${String(t.nightTemp)}
              @input=${y("nightTemp")}
            />
            <label class="slider-row" for="in-room-temp">
              <span>${o.calc_room_temp}</span>
              <strong id="out-room-temp">${x(t.roomTemp,u,1)} °C</strong>
            </label>
            <input
              id="in-room-temp"
              type="range"
              min="12"
              max="30"
              step="0.5"
              .value=${String(t.roomTemp)}
              @input=${y("roomTemp")}
            />
            <label class="slider-row" for="in-room-rh">
              <span>${o.calc_room_rh}</span>
              <strong id="out-room-rh">${t.roomRh}%</strong>
            </label>
            <input
              id="in-room-rh"
              type="range"
              min="25"
              max="85"
              step="1"
              .value=${String(t.roomRh)}
              @input=${y("roomRh")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${o.calc_night_rh_out}</div>
                <div class="metric-value" id="out-night-rh">
                  ${x(c.nightRh,u,1)} <small>%</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_delta_ah}</div>
                <div class="metric-value" id="out-delta-ah">
                  ${c.deltaAh>=0?"+":""}${x(c.deltaAh,u,1)}
                  <small>g/m³</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_tent_ah}</div>
                <div class="metric-value" id="out-tent-ah">
                  ${x(c.tentAh,u,1)} <small>g/m³</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_room_ah}</div>
                <div class="metric-value" id="out-room-ah">
                  ${x(c.roomAh,u,1)} <small>g/m³</small>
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
          <div class="calc-visual" data-chart-slot="night">${bt($)}</div>
        </div>
      </div>
    `}else{let $=Math.max(0,Math.min(100,Math.round(g.tapPct))),S=Math.max(0,100-$);R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="ec">
        <div class="panel-title">${o.calc_ec_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="result-subhead" style="margin-top: 0;">
              ${o.calc_ec_ppm_heading||"EC \u2194 PPM Converter"}
            </div>
            <label class="slider-row" for="in-ec">
              <span>${o.calc_ec_in}</span>
              <strong id="out-ec">${x(t.ecVal,u,2)} mS/cm</strong>
            </label>
            <input
              id="in-ec"
              type="range"
              min="0"
              max="3.2"
              step="0.05"
              .value=${String(t.ecVal)}
              @input=${y("ecVal")}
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
              ${o.calc_ec_mix_heading||"Tap / RO Water Mix"}
            </div>
            <label class="slider-row" for="in-tap-ec">
              <span>${o.calc_tap_ec}</span>
              <strong id="out-tap-ec">${x(t.tapEc,u,2)} mS/cm</strong>
            </label>
            <input
              id="in-tap-ec"
              type="range"
              min="0.1"
              max="1.5"
              step="0.05"
              .value=${String(t.tapEc)}
              @input=${y("tapEc")}
            />
            <label class="slider-row" for="in-base-ec">
              <span>${o.calc_base_ec}</span>
              <strong id="out-base-ec">${x(t.baseEc,u,2)} mS/cm</strong>
            </label>
            <input
              id="in-base-ec"
              type="range"
              min="0.05"
              max="0.8"
              step="0.05"
              .value=${String(t.baseEc)}
              @input=${y("baseEc")}
            />
            <label class="slider-row" for="in-mix-l">
              <span>${o.calc_volume_l}</span>
              <strong id="out-mix-l">${t.mixLiters} L</strong>
            </label>
            <input
              id="in-mix-l"
              type="range"
              min="1"
              max="100"
              step="1"
              .value=${String(t.mixLiters)}
              @input=${y("mixLiters")}
            />
            <div class="mix-ratio-bar" aria-hidden="true">
              <div class="mix-seg-tap" style=${`width: ${$}%`}>
                ${$>=18?`${$}%`:""}
              </div>
              <div class="mix-seg-ro" style=${`width: ${S}%`}>
                ${S>=18?`${S}%`:""}
              </div>
            </div>
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${o.calc_tap_out}</div>
                <div class="metric-value" id="out-tap-l">
                  ${x(g.tapL,u,1)} <small>L</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${o.calc_ro_out}</div>
                <div class="metric-value" id="out-ro-l">
                  ${x(g.roL,u,1)} <small>L</small>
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
      <div class="calc-subnav" role="group" aria-label=${o.tabs.calculators||"Calculators"}>
        ${M.map($=>p`
            <button
              type="button"
              class="pill ${f===$.key?"active":""}"
              aria-pressed=${f===$.key?"true":"false"}
              data-calc=${$.key}
              @click=${()=>l.onSelectCalcKind($.key)}
            >
              ${$.label}
            </button>
          `)}
      </div>
      ${i&&n?p`
            <button
              type="button"
              class="mini-btn"
              id="btn-reset-live"
              @click=${()=>l.onResetLive()}
            >
              ↺ ${o.calc_reset_live||"Reset to live values"}${L}
            </button>
          `:m}
    </div>
    ${R}
  `}function yi(a){return a.toLowerCase().replace(/[-–—_/\u00a0]+/g," ").replace(/\s+/g," ").trim()}function xi(a){return a.replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/ß/g,"ss").normalize("NFD").replace(/[\u0300-\u036f]/g,"")}function $i(a){return a.normalize("NFD").replace(/[\u0300-\u036f]/g,"")}function me(a,r){let t=yi(r);if(!t)return!0;let e=yi(a);if(e.includes(t))return!0;let i=xi(t);if(xi(e).includes(i))return!0;let n=$i(t);return $i(e).includes(n)}function wi(a){let r=Array.isArray(a.glossary)?a.glossary:[],t=new Set,e=[];for(let i of r)i.cat&&!t.has(i.cat)&&(t.add(i.cat),e.push(i.cat));return e}function Xa(a,r){let t=r||"en";return[...a].sort((e,i)=>e.term.localeCompare(i.term,t,{sensitivity:"base"}))}function tn({loc:a,handbookMode:r,search:t,glossaryCategoryIdx:e=null}){if(r==="glossary"){let s=Array.isArray(a.glossary)?a.glossary:[],l=wi(a),o=e!==null&&e>=0&&e<l.length?l[e]:null;return{matched:s.filter(u=>o&&u.cat!==o?!1:me([u.term,u.def,u.cat].join(" "),t)).length,total:s.length}}let i=Array.isArray(a.chapters)?a.chapters:[];return{matched:i.filter(s=>me([s.num,s.title,s.keywords||"",...s.points||[]].join(" "),t)).length,total:i.length}}function ki({loc:a,handbookMode:r,search:t,glossaryCategoryIdx:e,docsUrl:i,callbacks:n}){let s=a.ui,l=r==="glossary",o=Array.isArray(a.chapters)?a.chapters:[],c=Array.isArray(a.glossary)?a.glossary:[],u=wi(a),d=e!==null&&e>=0&&e<u.length?e:null,h=d!==null?u[d]:null,g=l?s.glossary_search_placeholder.replace("{count}",String(c.length)):s.search_placeholder,b=s.hb_chapters.replace("{count}",String(o.length)),f=s.hb_glossary.replace("{count}",String(c.length)),y=a.glossary_file||"glossary.md",L=tn({loc:a,handbookMode:r,search:t,glossaryCategoryIdx:d}),M;if(l){let $=Xa(c,a.number_locale).filter(S=>h&&S.cat!==h?!1:me([S.term,S.def,S.cat].join(" "),t));M=$.length>0?$.map(S=>p`
              <article class="glossary-row" data-glossary-term=${S.term}>
                <div class="glossary-row-head">
                  <div class="glossary-row-title">
                    <strong class="glossary-term">${S.term}</strong>
                    <span class="badge badge-soft">${S.cat}</span>
                  </div>
                  <a
                    class="link-btn glossary-row-link"
                    href=${i(S.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${s.read_chapter} ↗</a
                  >
                </div>
                <p class="glossary-def">${S.def}</p>
              </article>
            `):p`<p class="hint" style="padding: 10px 0;">${s.no_glossary_matches}</p>`}else{let R=o.filter($=>me([$.num,$.title,$.keywords||"",...$.points||[]].join(" "),t));M=R.length>0?R.map($=>p`
              <article class="chapter-row" data-chapter-num=${$.num}>
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${$.num}</span>
                    <strong>${$.title}</strong>
                  </span>
                  <a
                    class="link-btn"
                    href=${i($.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${s.read_chapter} ↗</a
                  >
                </div>
                <ul class="clean-list chapter-points">
                  ${($.points||[]).map(S=>p`<li>${S}</li>`)}
                </ul>
              </article>
            `):p`<p class="hint" style="padding: 10px 0;">${s.no_matches}</p>`}return p`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${l?"":"active"}"
          aria-pressed=${l?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>n.onSelectHandbookMode("chapters")}
        >
          ${b}
        </button>
        <button
          type="button"
          class="pill ${l?"active":""}"
          aria-pressed=${l?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>n.onSelectHandbookMode("glossary")}
        >
          ${f}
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
          @input=${R=>{let $=R.target;$&&n.onSearchInput($.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${L.matched} / ${L.total}
        </span>
      </div>
      ${l&&u.length>1?p`
            <div
              class="glossary-cat-pills"
              role="group"
              aria-label=${s.hb_glossary.replace("{count}",String(c.length))}
            >
              <button
                type="button"
                class="mini-btn ${d===null?"active":""}"
                aria-pressed=${d===null?"true":"false"}
                data-glossary-cat="all"
                @click=${()=>n.onSelectGlossaryCategory(null)}
              >
                ${s.glossary_cat_all||"All"}
              </button>
              ${u.map((R,$)=>p`
                  <button
                    type="button"
                    class="mini-btn ${d===$?"active":""}"
                    aria-pressed=${d===$?"true":"false"}
                    data-glossary-cat=${String($)}
                    @click=${()=>n.onSelectGlossaryCategory($)}
                  >
                    ${R}
                  </button>
                `)}
            </div>
          `:m}
      <div class="chapter-list" data-search-results>${M}</div>
      ${l?p`
            <p class="hint" style="margin-top: 12px;">
              <a
                class="link-btn"
                href=${i(y)}
                target="_blank"
                rel="noopener noreferrer"
                >${s.open_glossary} ↗</a
              >
            </p>
          `:m}
    </div>
  `}var ie=class extends At{};ie.directiveName="unsafeSVG",ie.resultType=2;var Je=ge(ie);var en=["M60 74 C56 64 53 56 51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 C67 56 64 64 60 74 Z","M58 74 C49 66 42 58 37 52 L40 50 L33 43 L36 41 L29 34 L32 32 L26 28 L21 24 L29 26 L31 23 L37 29 L39 27 L45 34 L47 32 L52 42 L54 41 C56 50 58 62 58 74 Z","M62 74 C71 66 78 58 83 52 L80 50 L87 43 L84 41 L91 34 L88 32 L94 28 L99 24 L91 26 L89 23 L83 29 L81 27 L75 34 L73 32 L68 42 L66 41 C64 50 62 62 62 74 Z","M57 75 C46 74 36 71 28 67 L30 65 L22 62 L24 59 L17 57 L11 53 L19 53 L21 51 L29 53 L31 51 L39 55 L41 53 C48 58 53 66 57 75 Z","M63 75 C74 74 84 71 92 67 L90 65 L98 62 L96 59 L103 57 L109 53 L101 53 L99 51 L91 53 L89 51 L81 55 L79 53 C72 58 67 66 63 75 Z"],rn=["M60 73 Q60 44 60 15","M58 73 Q42 51 24 27","M62 73 Q78 51 96 27","M57 74 Q36 65 15 54","M63 74 Q84 65 105 54"],an=["M60 58 L54 51 M60 58 L66 51","M60 47 L53 40 M60 47 L67 40","M60 36 L55 30 M60 36 L65 30","M60 26 L57 21 M60 26 L63 21","M47 58 L39 54 M47 58 L46 49","M39 47 L31 44 M39 47 L38 38","M31 36 L26 34 M31 36 L32 30","M73 58 L81 54 M73 58 L74 49","M81 47 L89 44 M81 47 L82 38","M89 36 L94 34 M89 36 L88 30","M41 66 L34 66 M41 66 L38 60","M28 60 L22 60 M28 60 L26 55","M79 66 L86 66 M79 66 L82 60","M92 60 L98 60 M92 60 L94 55"];function nt(a){let r=a.veinWidth??1.25,t=a.lateralWidth??.65,e=a.lateralOpacity??.68,i=a.petioleColor??a.stroke,n=a.defs?`<defs>${a.defs}</defs>`:"",s=en.map(c=>`<path d="${c}" fill="${a.fill}" stroke="${a.stroke}" stroke-width="1.15" stroke-linejoin="round"/>`).join(""),l=rn.map(c=>`<path d="${c}" stroke="${a.veinColor}" stroke-width="${r}" stroke-linecap="round" fill="none"/>`).join(""),o=an.map(c=>`<path d="${c}" stroke="${a.veinColor}" stroke-width="${t}" stroke-linecap="round" fill="none" opacity="${e}"/>`).join("");return`${n}${a.underlay??""}<path d="M60 73 Q60.5 83 59.5 91" stroke="${i}" stroke-width="2.5" stroke-linecap="round" fill="none"/>${s}${l}${o}${a.extra??""}`}function Si(a){let r="#2e9e5b",t="rgba(46, 158, 91, 0.22)",e="#7b8d81",i=a==="lower"||a==="whole"?r:e,n=a==="upper"||a==="whole"?r:e,s=a==="flowers"||a==="whole"?"#d99b26":e,l=a==="whole"?r:e,o="";return a==="lower"?o=`<ellipse cx="24" cy="40" rx="20" ry="7.5" fill="${t}"/>`:a==="upper"?o=`<ellipse cx="24" cy="24" rx="18" ry="7" fill="${t}"/>`:a==="flowers"?o='<ellipse cx="24" cy="11.5" rx="9" ry="9" fill="rgba(217, 155, 38, 0.24)"/>':a==="whole"&&(o=`<ellipse cx="24" cy="28" rx="20" ry="22" fill="${t}"/>`),`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      ${o}
      <path d="M13 51 L15.5 61 H32.5 L35 51 Z" fill="none" stroke="${e}" stroke-width="1.5" stroke-linejoin="round"/>
      <line x1="11.5" y1="51" x2="36.5" y2="51" stroke="${e}" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M24 51 L24 14" stroke="${l}" stroke-width="2" stroke-linecap="round"/>
      <path d="M24 39 L15 34 M24 39 L33 34 M24 25 L16 21 M24 25 L32 21" stroke="${l}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M24 4 C27 7 29.5 11 28 16 C26.5 18 21.5 18 20 16 C18.5 11 21 7 24 4 Z" fill="${s}" opacity="0.95"/>
      <path d="M21 13 C18 11 17 13 19 16 M27 13 C30 11 31 13 29 16" stroke="${s}" stroke-width="1.3" stroke-linecap="round" fill="none"/>
      <path d="M23 24 C15 19 10 20 7 24 L11 25 L9 27 C14 27 19 26 23 24 Z" fill="${n}"/>
      <path d="M25 24 C33 19 38 20 41 24 L37 25 L39 27 C34 27 29 26 25 24 Z" fill="${n}"/>
      <path d="M23 39 C13 34 8 36 4 41 L9 41.5 L7 44 C13 44 19 42 23 39 Z" fill="${i}"/>
      <path d="M25 39 C35 34 40 36 44 41 L39 41.5 L41 44 C35 44 29 42 25 39 Z" fill="${i}"/>
      ${a==="pests"?`<circle cx="32" cy="34" r="9.5" fill="rgba(217, 83, 79, 0.14)" stroke="#d9534f" stroke-width="1.5"/>
         <line x1="39" y1="41" x2="45" y2="47" stroke="#d9534f" stroke-width="2.2" stroke-linecap="round"/>
         <circle cx="30" cy="32" r="1.4" fill="#d9534f"/>
         <circle cx="35" cy="36" r="1.2" fill="#d9534f"/>
         <circle cx="29" cy="37" r="1" fill="#d9534f"/>`:""}
    </svg>
  `}function Ci(a){let r=`fg-${a}`,t="";switch(a){case"n_def":t=nt({defs:`<radialGradient id="${r}-bg" cx="50%" cy="76%" r="72%">
          <stop offset="0%" stop-color="#a8ba45"/>
          <stop offset="55%" stop-color="#d8cd4e"/>
          <stop offset="100%" stop-color="#efe06a"/>
        </radialGradient>`,fill:`url(#${r}-bg)`,stroke:"#8c8427",veinColor:"#a89f36",veinWidth:1.15});break;case"mg_def":t=nt({defs:`<radialGradient id="${r}-bg" cx="50%" cy="68%" r="68%">
          <stop offset="0%" stop-color="#87b848"/>
          <stop offset="48%" stop-color="#dfc443"/>
          <stop offset="100%" stop-color="#e5b835"/>
        </radialGradient>`,fill:`url(#${r}-bg)`,stroke:"#296935",veinColor:"#1d6b2f",veinWidth:2.05,lateralWidth:1.1,lateralOpacity:.92});break;case"k_def":t=nt({defs:`<radialGradient id="${r}-bg" cx="50%" cy="64%" r="62%">
          <stop offset="0%" stop-color="#3c8e4b"/>
          <stop offset="68%" stop-color="#589f52"/>
          <stop offset="86%" stop-color="#d49635"/>
          <stop offset="100%" stop-color="#b84a1c"/>
        </radialGradient>`,fill:`url(#${r}-bg)`,stroke:"#8f3714",veinColor:"#286432",petioleColor:"#316939",extra:'<path d="M51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 M29 34 L26 28 L21 24 L29 26 L31 23 M91 34 L94 28 L99 24 L91 26 L89 23 M17 57 L11 53 L19 53 M103 57 L109 53 L101 53" stroke="#9e3d14" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'});break;case"p_def":t=nt({defs:`<linearGradient id="${r}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#225247"/>
          <stop offset="55%" stop-color="#2b6152"/>
          <stop offset="100%" stop-color="#1e4942"/>
        </linearGradient>`,fill:`url(#${r}-bg)`,stroke:"#183832",veinColor:"#48375c",petioleColor:"#6d3b6e",extra:'<g opacity="0.82"><ellipse cx="59" cy="39" rx="5.5" ry="7.5" fill="#6f3e73"/><ellipse cx="42" cy="49" rx="5" ry="3.8" fill="#7c4738"/><ellipse cx="77" cy="48" rx="5.2" ry="3.8" fill="#6f3e73"/><ellipse cx="32" cy="60" rx="4" ry="2.8" fill="#5e3263"/><ellipse cx="86" cy="59" rx="4.2" ry="2.8" fill="#7c4738"/></g>'});break;case"ca_def":t=nt({defs:`<linearGradient id="${r}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#53a458"/>
          <stop offset="100%" stop-color="#3c8646"/>
        </linearGradient>`,fill:`url(#${r}-bg)`,stroke:"#265c2e",veinColor:"#2d6d37",extra:'<g><circle cx="57" cy="33" r="4.1" fill="#d9c64a" opacity="0.55"/><circle cx="57" cy="33" r="2.7" fill="#8f3816"/><circle cx="63" cy="46" r="3.6" fill="#d9c64a" opacity="0.5"/><circle cx="63" cy="46" r="2.3" fill="#7d2f12"/><circle cx="42" cy="47" r="3.8" fill="#d9c64a" opacity="0.5"/><circle cx="42" cy="47" r="2.5" fill="#993e1a"/><circle cx="77" cy="43" r="3.5" fill="#d9c64a" opacity="0.5"/><circle cx="77" cy="43" r="2.2" fill="#8f3816"/><circle cx="30" cy="59" r="3.1" fill="#d9c64a" opacity="0.5"/><circle cx="30" cy="59" r="2.0" fill="#7d2f12"/><circle cx="88" cy="58" r="3.2" fill="#d9c64a" opacity="0.5"/><circle cx="88" cy="58" r="2.1" fill="#943b18"/></g>'});break;case"fe_lock":t=nt({defs:`<radialGradient id="${r}-bg" cx="50%" cy="62%" r="62%">
          <stop offset="0%" stop-color="#f7ea59"/>
          <stop offset="70%" stop-color="#f2dd46"/>
          <stop offset="100%" stop-color="#e3ca36"/>
        </radialGradient>`,fill:`url(#${r}-bg)`,stroke:"#1d6b2d",veinColor:"#146627",veinWidth:2.15,lateralWidth:1.2,lateralOpacity:.95});break;case"s_def":t=nt({defs:`<radialGradient id="${r}-bg" cx="50%" cy="74%" r="68%">
          <stop offset="0%" stop-color="#f0ec65"/>
          <stop offset="52%" stop-color="#d2e45c"/>
          <stop offset="100%" stop-color="#8ec458"/>
        </radialGradient>`,fill:`url(#${r}-bg)`,stroke:"#6f8f2d",veinColor:"#a2b842",veinWidth:1.1});break;case"ph_fluct":t=nt({defs:`<linearGradient id="${r}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5da357"/>
          <stop offset="100%" stop-color="#428246"/>
        </linearGradient>`,fill:`url(#${r}-bg)`,stroke:"#2d5c30",veinColor:"#2c6132",extra:'<path d="M55 26 Q64 29 63 42 Q54 39 55 26 Z" fill="#e0b234" opacity="0.9"/><path d="M38 42 Q49 41 47 51 Q37 51 38 42 Z" fill="#9c451d" opacity="0.85"/><path d="M72 41 Q84 39 83 50 Q72 52 72 41 Z" fill="#e0b234" opacity="0.88"/><circle cx="62" cy="54" r="3.4" fill="#823716" opacity="0.88"/><path d="M22 57 Q31 54 32 62 Q24 64 22 57 Z" fill="#c77a28" opacity="0.85"/>'});break;case"ec_burn":t=nt({defs:`<linearGradient id="${r}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3c8f49"/>
          <stop offset="100%" stop-color="#2c7539"/>
        </linearGradient>`,fill:`url(#${r}-bg)`,stroke:"#1f5428",veinColor:"#266330",extra:'<g><path d="M57.5 20 L60 11 L62.5 20 Z" fill="#d9b23a"/><path d="M58.4 17.5 L60 11 L61.6 17.5 Z" fill="#7c2f10"/><path d="M27 29 L21 24 L29 25 Z" fill="#d9b23a"/><path d="M25.5 27.5 L21 24 L27.5 25 Z" fill="#7c2f10"/><path d="M93 29 L99 24 L91 25 Z" fill="#d9b23a"/><path d="M94.5 27.5 L99 24 L92.5 25 Z" fill="#7c2f10"/><path d="M18 56 L11 53 L19 52.5 Z" fill="#7c2f10"/><path d="M102 56 L109 53 L101 52.5 Z" fill="#7c2f10"/></g>'});break;case"pm":t=nt({defs:`<radialGradient id="${r}-pm" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
          <stop offset="62%" stop-color="#ecf2ed" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#dce6de" stop-opacity="0"/>
        </radialGradient>`,fill:"#428b4d",stroke:"#23542b",veinColor:"#2a6333",extra:`<g><ellipse cx="59" cy="36" rx="9" ry="6.8" fill="url(#${r}-pm)"/><ellipse cx="44" cy="49" rx="8" ry="5.6" fill="url(#${r}-pm)"/><ellipse cx="77" cy="46" rx="8.5" ry="5.8" fill="url(#${r}-pm)"/><ellipse cx="30" cy="59" rx="6" ry="4" fill="url(#${r}-pm)"/><circle cx="59" cy="36" r="2.2" fill="#f7faf7"/><circle cx="77" cy="46" r="1.8" fill="#f7faf7"/></g>`});break;case"mites":t=nt({fill:"#468d4f",stroke:"#24572c",veinColor:"#2c6634",extra:`<g fill="#f5e678"><circle cx="57" cy="27" r="1.1"/><circle cx="62" cy="31" r="1.2"/><circle cx="58" cy="36" r="1.0"/><circle cx="63" cy="41" r="1.1"/><circle cx="44" cy="43" r="1.1"/><circle cx="48" cy="48" r="1.2"/><circle cx="41" cy="49" r="1.0"/><circle cx="74" cy="43" r="1.1"/><circle cx="79" cy="48" r="1.2"/><circle cx="73" cy="51" r="1.0"/><circle cx="32" cy="58" r="1.1"/><circle cx="87" cy="58" r="1.1"/></g>
        <g stroke="#e6f0e9" stroke-width="0.75" opacity="0.86" fill="none"><path d="M46 62 Q60 56 74 62"/><path d="M48 66 Q60 61 72 66"/><path d="M51 56 L69 68 M69 56 L51 68"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12.5" rx="3.2" ry="4" fill="#c97228"/><circle cx="10.8" cy="11.5" r="0.9" fill="#4f290d"/><circle cx="13.2" cy="11.5" r="0.9" fill="#4f290d"/><path d="M9 10 L6 8 M9 12 L5.5 12 M9 14 L6 16 M15 10 L18 8 M15 12 L18.5 12 M15 14 L18 16" stroke="#7d4416" stroke-width="0.9" stroke-linecap="round"/></g>`});break;case"thrips":t=nt({fill:"#438c4d",stroke:"#22542a",veinColor:"#2a6432",extra:`<path d="M56 26 Q63 32 58 41 Q64 47 59 55 M37 44 Q46 47 48 56 M76 41 Q82 47 74 56" stroke="#dce6ed" stroke-width="3.4" stroke-linecap="round" fill="none" opacity="0.88"/>
        <g fill="#1c2226"><circle cx="59" cy="31" r="1.0"/><circle cx="61" cy="44" r="1.1"/><circle cx="58" cy="52" r="0.9"/><circle cx="44" cy="49" r="1.0"/><circle cx="77" cy="48" r="1.0"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="1.6" ry="5.5" transform="rotate(28 12 12)" fill="#c9a536" stroke="#755c14" stroke-width="0.7"/></g>`});break;case"aphids":t=nt({fill:"#489151",stroke:"#25592c",veinColor:"#2c6834",extra:`<g fill="#b5e346" stroke="#3c691c" stroke-width="0.75">
          <ellipse cx="59" cy="61" rx="2.4" ry="3.3"/><ellipse cx="64" cy="66" rx="2.3" ry="3.1"/><ellipse cx="55" cy="68" rx="2.2" ry="3.0"/><ellipse cx="61" cy="54" rx="2.1" ry="2.8"/><ellipse cx="57" cy="76" rx="1.9" ry="2.6"/>
        </g>
        <path d="M58 58 L56 56 M60 58 L62 56 M63 63 L61 61 M65 63 L67 61" stroke="#3c691c" stroke-width="0.7" stroke-linecap="round"/>
        <ellipse cx="75" cy="52" rx="3.2" ry="2.4" fill="#d9f0ff" stroke="#7fb9e0" stroke-width="0.7" opacity="0.9"/>`});break;case"whiteflies":t=nt({fill:"#468f4f",stroke:"#25592c",veinColor:"#2b6734",extra:`<g fill="#ffffff" stroke="#8597a6" stroke-width="0.8" stroke-linejoin="round">
          <path d="M84 22 L93 16 L90 25 Z M84 22 L93 28 L90 19 Z"/>
          <path d="M25 22 L16 16 L19 25 Z M25 22 L16 28 L19 19 Z"/>
          <path d="M95 40 L103 35 L101 43 Z M95 40 L103 45 L101 37 Z"/>
          <path d="M18 42 L10 38 L12 45 Z M18 42 L10 47 L12 40 Z"/>
        </g>
        <g fill="#f0e48c"><circle cx="84" cy="22" r="1.2"/><circle cx="25" cy="22" r="1.2"/><circle cx="95" cy="40" r="1.1"/></g>`});break;case"broad_mites":t=`<defs><linearGradient id="${r}-sh" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#358546"/><stop offset="65%" stop-color="#75692c"/><stop offset="100%" stop-color="#5c4620"/>
      </linearGradient></defs>
      <path d="M52 86 L52 46" stroke="#245c2c" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M52 72 C42 54 44 31 57 18 C64 31 69 47 59 72 Z" fill="url(#${r}-sh)" stroke="#1d5227" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M51 68 C33 64 22 49 30 39 C38 45 45 54 51 68 Z" fill="#469452" stroke="#1d5227" stroke-width="1.35"/>
      <path d="M52 54 Q40 42 35 30 Q47 36 52 49" fill="#827031" stroke="#3f3616" stroke-width="1.2"/>
      <circle cx="82" cy="34" r="15" fill="#edf5ef" stroke="#266131" stroke-width="2.2"/>
      <circle cx="82" cy="34" r="12" fill="none" stroke="#a6c7ad" stroke-width="0.9" stroke-dasharray="2 2"/>
      <line x1="93" y1="45" x2="105" y2="57" stroke="#266131" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="82" cy="30" rx="4" ry="2.8" fill="#d9ba52" stroke="#856e1d" stroke-width="0.8"/>
      <text x="82" y="42.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="700" fill="#1d5227">60\xD7</text>`;break;case"light_stress":t=`<defs>
        <linearGradient id="${r}-bleach" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#60a85b"/><stop offset="55%" stop-color="#e3de6b"/><stop offset="100%" stop-color="#f7f4b2"/>
        </linearGradient>
      </defs>
      <rect x="34" y="7" width="52" height="5.5" rx="2.5" fill="#52606d" stroke="#2f3b45" stroke-width="1"/>
      <g stroke="#f0b429" stroke-width="1.8" stroke-linecap="round" opacity="0.9">
        <line x1="42" y1="15" x2="36" y2="29"/><line x1="54" y1="15" x2="52" y2="30"/><line x1="66" y1="15" x2="68" y2="30"/><line x1="78" y1="15" x2="84" y2="29"/>
      </g>
      <path d="M60 88 L60 52" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 60 C42 66 25 53 18 33 L24 38 L22 42 C33 52 46 54 60 51 Z" fill="#4f9c58" stroke="#24592b" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M60 60 C78 66 95 53 102 33 L96 38 L98 42 C87 52 74 54 60 51 Z" fill="url(#${r}-bleach)" stroke="#8c8224" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M36 53 L48 53 M72 53 L84 53" stroke="#2d6b35" stroke-width="0.9" opacity="0.6"/>`;break;case"n_tox":t=`<defs><linearGradient id="${r}-claw" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#19632c"/><stop offset="100%" stop-color="#0e3d1a"/>
      </linearGradient></defs>
      <path d="M60 88 L60 36" stroke="#12421e" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 44 C42 36 22 41 18 70 C24 58 31 53 38 54 C46 54 53 54 60 53 Z" fill="url(#${r}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M60 44 C78 36 98 41 102 70 C96 58 89 53 82 54 C74 54 67 54 60 53 Z" fill="url(#${r}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M36 44 Q46 42 54 46 M66 46 Q74 42 84 44" stroke="#75c787" stroke-width="1.2" stroke-linecap="round" fill="none" opacity="0.55"/>
      <path d="M60 36 C55 24 57 18 60 14 C63 18 65 24 60 36 Z" fill="#175927" stroke="#092910" stroke-width="1.2"/>`;break;case"wind_burn":t=`<path d="M66 88 L66 34" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M66 44 C82 37 97 39 105 46 C93 51 80 51 66 51 Z" fill="#4b9955" stroke="#24592b" stroke-width="1.4"/>
      <path d="M66 44 C50 38 39 51 45 69 C50 56 56 54 66 54 Z" fill="#34753d" stroke="#1b4a22" stroke-width="1.5"/>
      <path d="M66 58 C84 54 96 60 101 70 C90 67 78 65 66 64 Z" fill="#3e8747" stroke="#1f5226" stroke-width="1.35"/>
      <g stroke="#2980b9" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M10 34 H34 L28 29"/><path d="M8 48 H32 L26 43"/><path d="M12 62 H34 L28 57"/>
      </g>`;break;case"overwater":t=`<defs><linearGradient id="${r}-pot" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#3c6685"/><stop offset="100%" stop-color="#284861"/>
      </linearGradient></defs>
      <path d="M32 64 L36 89 H84 L88 64 Z" fill="url(#${r}-pot)" stroke="#1d384d" stroke-width="1.5" stroke-linejoin="round"/>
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
      <ellipse cx="92" cy="51.5" rx="7.8" ry="3.8" transform="rotate(14 92 51.5)" fill="#6ec071" stroke="#2c6b34" stroke-width="1.1"/>`;break;case"botrytis":t=`<defs><radialGradient id="${r}-rot" cx="50%" cy="50%" r="55%">
        <stop offset="0%" stop-color="#5e5248"/><stop offset="65%" stop-color="#87796c"/><stop offset="100%" stop-color="#a89b8d"/>
      </radialGradient></defs>
      <path d="M60 78 L60 91" stroke="#285c2d" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 12 C72 19 79 34 78 52 C77 65 73 74 68 78 H52 C47 74 43 65 42 52 C41 34 48 19 60 12 Z" fill="#468a4b" stroke="#235227" stroke-width="1.5"/>
      <path d="M46 28 C41 25 38 29 43 34 M74 28 C79 25 82 29 77 34 M43 56 C37 54 35 59 42 63 M77 58 C83 56 84 61 76 64" fill="#5aa35c" stroke="#235227" stroke-width="1.1"/>
      <ellipse cx="60" cy="48" rx="12.5" ry="16" fill="url(#${r}-rot)" stroke="#5c5046" stroke-width="1.1" stroke-dasharray="2.5 1.5"/>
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
      </g>`;break;default:t=nt({fill:"#489451",stroke:"#25592c",veinColor:"#2c6834"})}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}function Mi({loc:a,zoneId:r,symptomId:t,docsUrl:e,activeCtx:i,live:n,canAskAi:s,callbacks:l}){let o=a.ui,c=a.decimal_sep||".",u=Array.isArray(a.triage_zones)?a.triage_zones:[],d=u.find(f=>f.id===r)||u[0];if(!d)return{template:m,zoneId:r,symptomId:t};let h=Array.isArray(d.symptoms)?d.symptoms:[],g=h.find(f=>f.id===t)||h[0];return g?{template:p`
    <div class="section-block">
      <div class="step-label">${o.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${Je(Si(d.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${u.map(f=>p`
              <button
                type="button"
                class="pill ${f.id===d.id?"active":""}"
                aria-pressed=${f.id===d.id?"true":"false"}
                data-zone=${f.id}
                @click=${()=>l.onSelectZone(f.id,f.symptoms[0]?.id??"")}
              >
                ${f.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${o.diag_step2}</div>
      <div class="pill-row">
        ${h.map(f=>p`
            <button
              type="button"
              class="pill pill-sub ${f.id===g.id?"active":""}"
              aria-pressed=${f.id===g.id?"true":"false"}
              data-symptom=${f.id}
              @click=${()=>l.onSelectSymptom(f.id)}
            >
              ${f.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${o.diag_cause}</div>
            <div class="result-title">${g.cause}</div>
          </div>
          <span class="badge badge-accent">${g.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${Je(Ci(g.id))}
            <div class="symptom-svg-caption">${o.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${o.diag_why}:</strong> ${g.why}
            </p>
            <div class="result-subhead">${o.diag_check}</div>
            <div data-live-slot="diag-live">
              ${oi(i,n,g.id,o,c)}
            </div>
            <ul class="clean-list">
              ${g.check.map(f=>p`<li>${f}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${o.diag_action}</div>
        <p class="result-text">${g.action}</p>
        ${g.confused?p`
              <p class="result-text">
                <strong>${o.diag_confused}:</strong> ${g.confused}
              </p>
            `:m}
        <div class="result-footer">
          <span class="hint">${o.diag_note}</span>
          <div class="diag-footer-actions">
            ${s&&l.onAskAiAboutSymptom?p`
                  <button
                    type="button"
                    class="mini-btn diag-ask-ai-btn"
                    data-ask-ai-symptom=${g.id}
                    @click=${()=>l.onAskAiAboutSymptom?.(g)}
                  >
                    ✨ ${o.diag_ask_ai_btn||"Ask AI about this symptom \u2192"}
                  </button>
                `:m}
            <a
              class="link-btn"
              href=${e(g.chapter)}
              target="_blank"
              rel="noopener noreferrer"
              >${o.read_chapter} ↗</a
            >
          </div>
        </div>
      </div>
    </div>
  `,zoneId:d.id,symptomId:g.id}:{template:m,zoneId:d.id,symptomId:""}}function Ti(a){return a==="variable"?"badge-tier-4":a==="stepped"?"badge-tier-3":a==="on_off"?"badge-tier-2":a==="passive"?"badge-tier-1":"badge-tier-0"}function nn(a){return a==="P0"?"badge-danger":a==="P1"?"badge-warn":a==="P2"?"badge-info":"badge-soft"}function sn(a){return a==="core"?"imp-core":a==="high"?"imp-high":a==="situational"?"imp-situational":a==="not_needed"?"imp-not-needed":"imp-optional"}function on(a){return a==="full"?"badge-tier-4":a==="precision"?"badge-tier-3":a==="starter"?"badge-tier-2":"badge-tier-0"}function ln(a){return String(a||"\u2014").replace(/^[★●◐○—–-]\s*/u,"").trim()||"\u2014"}function cn(a){return a==="core"?p`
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
  `}function Li({loc:a,lang:r,reports:t,recipesUrl:e,docsUrl:i,callbacks:n}){let s=a.ui,l=a.decimal_sep||".",o=Array.isArray(t)?t:[],c=o.length>1,u=Array.isArray(a.chapters)&&a.chapters[0]?.file||"00-planning-and-setup-basics.md",d=s.setup_tiers||{},h=[{code:"T0",tier:"none",label:d.none||"Not configured"},{code:"T1",tier:"passive",label:d.passive||"Monitor only"},{code:"T2",tier:"on_off",label:d.on_off||"On / Off"},{code:"T3",tier:"stepped",label:d.stepped||"Stepped"},{code:"T4",tier:"variable",label:d.variable||"Variable / Loop"}];return p`
    <div class="section-block">
      ${c?p`<div class="panel-title">${s.setup_title}</div>`:m}
      <div class="tier-legend" aria-label=${s.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${s.setup_legend_title||"Control tiers:"}
        </span>
        ${h.map(g=>p`
            <span class="tier-legend-item">
              <span class="badge ${Ti(g.tier)}">${g.code}</span>
              ${g.label}
            </span>
          `)}
      </div>

      ${o.map((g,b)=>{let f=g.i18n?.[r]||g.i18n?.en||g,y=Array.isArray(f.capabilities)?f.capabilities:[],L=Array.isArray(f.recommendations)?f.recommendations:[],M=x(Number(g.observed_hours||0),l,1),R=x(Number(g.observed_hours||0),l,0),$=x(Number(g.warmup_hours||72),l,0),S;L.length>0?S=p`<span class="badge badge-warn">
            ${s.setup_status_recs.replace("{count}",String(L.length))}
          </span>`:g.warmup_complete?S=p`<span class="badge badge-ok">${s.setup_status_ok}</span>`:S=p`<span class="badge badge-soft">
            ${s.setup_status_warmup.replace("{observed}",M).replace("{warmup}",$)}
          </span>`;let D=c?g.growbox:s.setup_title;return p`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${D}</div>
              <div class="setup-header-badges">
                ${f.setup_stage_label?p`<span class="badge ${on(g.setup_stage)}">
                      ${f.setup_stage_label}
                    </span>`:m}
                ${S}
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>${s.setup_col_importance||"Importance"}</th>
                    <th>${s.setup_col_subsystem}</th>
                    <th>${s.setup_col_tier}</th>
                    <th>${s.setup_col_details}</th>
                  </tr>
                </thead>
                <tbody>
                  ${y.map(A=>{let F=!!(A.tier&&A.tier!=="none"),T=A.importance==="not_needed"&&!F,G=A.tier_code?`${A.tier_code} \xB7 `:"",Y=ln(A.importance_label),K=m;if(A.advisor_status==="bottleneck"&&A.recommendation_code){let _=`rec-${b}-${A.recommendation_code}`;K=p`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${_}
                        @click=${()=>n.onScrollToRecommendation(_)}
                      >
                        ${s.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else A.advisor_status==="room_ok"&&A.advisor_status_label?K=p`<span class="setup-row-status setup-row-ok">
                        ${A.advisor_status_label}
                      </span>`:A.advisor_status==="not_needed"&&A.advisor_status_label&&(K=p`<span class="hint">
                        ${A.advisor_status_label}
                      </span>`);return p`
                      <tr class=${F?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${sn(A.importance)}">
                          <span class="setup-imp-wrap">
                            ${cn(A.importance)}
                            <span>${Y}</span>
                          </span>
                        </td>
                        <td><strong>${A.label||A.subsystem||""}</strong></td>
                        <td>
                          ${T?p`<span class="badge badge-tier-0">
                                ${Y}
                              </span>`:p`<span class="badge ${Ti(A.tier)}">
                                ${`${G}${A.tier_label||A.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${A.detail||K!==m?p`${A.detail||""}${K}`:p`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${L.length>0?p`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${s.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${L.map(A=>p`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${b}-${A.code||""}`}
                          >
                            <span class="badge ${nn(A.priority)}">
                              ${A.priority||""}
                            </span>
                            <div>
                              <strong>${A.title||""}:</strong>
                              <span>${A.reason||""}</span>
                            </div>
                          </li>
                        `)}
                    </ul>
                  </div>
                `:m}

            ${g.warmup_complete?L.length===0?p`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${s.setup_all_good.replace("{observed}",R)}
                      </span>
                    </div>
                  `:m:p`
                  <div class="checklist-box">
                    <span class="hint">
                      ${s.setup_warmup_note.replace("{observed}",M).replaceAll("{warmup}",$)}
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
              >${s.setup_recipes_link} ↗</a
            >`:m}
        <a
          class="link-btn"
          href=${i(u)}
          target="_blank"
          rel="noopener noreferrer"
          >${s.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function Ai({loc:a,lang:r,config:t,genetics:e,phaseMetric:i,phases:n,substrates:s,activeCtx:l,live:o,liveEntries:c,allLiveZones:u,callbacks:d}){let h=a.ui,g=a.decimal_sep||".",b=l?.phase||t.active_phase||null,f=t.active_substrate||null,y=Array.isArray(t.active_entries)?t.active_entries:null,L=!!(y&&y.length>=2),M=y?y.filter(v=>Array.isArray(v.deviations)&&v.deviations.length>0):[],R=e==="autoflower",$=Number(t.autoflower_hours_on)||18,S=Math.max(0,Math.round((24-$)*10)/10),D=`${x($,g)}/${x(S,g)}`,A=h.targets_genetics_auto.replace("{sched}",D),F=n.some(v=>!!v.akf_rh_cap_active),T=h.live_actual_prefix||"Live",G=[{key:"vpd",label:h.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:h.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:h.chart_metric_rh||"RH %"},{key:"dli",label:h.chart_metric_dli||"DLI"}],Y=gi({phases:n,metric:i,lang:r,sep:g,activePhase:b,activeEntries:y,live:o,liveEntries:c,t:h}),K=bi({substrates:s,lang:r,sep:g,activeSub:f,activeEntries:y,liveZones:u.length?u:o?.zones||[],t:h}),_=l?.targets||{},C=o?.isLightsOn===!1&&_.night_temp_c?_.night_temp_c:_.day_temp_c;return p`
    <div class="section-block">
      ${M.length>0?p`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${h.deviations_title}
              </div>
              ${M.map(v=>p`
                  <div class="deviation-group">
                    <div class="deviation-tent">${v.name}</div>
                    <ul class="clean-list">
                      ${(v.deviations||[]).map(E=>{let z=E.i18n?.[r]||E.i18n?.en||{};return p`
                          <li>
                            <strong>${z.label||""}:</strong>
                            <code>${z.configured||""}</code>
                            <span class="hint">
                              (${h.deviations_rec} ${z.recommended||""} ·
                              ${z.source||""})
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
          ${h.chart_phase_title||h.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${G.map(v=>p`
              <button
                type="button"
                class="mini-btn ${i===v.key?"active":""}"
                aria-pressed=${i===v.key?"true":"false"}
                data-chart-metric=${v.key}
                @click=${()=>d.onSelectPhaseMetric(v.key)}
              >
                ${v.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${bt(Y)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${h.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${R?"":"active"}"
            aria-pressed=${R?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>d.onSelectGenetics("photoperiod")}
          >
            ${h.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${R?"active":""}"
            aria-pressed=${R?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>d.onSelectGenetics("autoflower")}
          >
            ${A}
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
            ${n.map(v=>{let E=y?y.filter(Dt=>Dt.phase===v.phase).map(Dt=>Dt.name):[],z=y?E.length>0:v.phase===b,N=!!(o&&l&&l.phase===v.phase),k=L&&E.length>0?`${h.active_badge} \xB7 ${E.join(", ")}`:h.active_badge,j=v.names?.[r]||v.names?.en||v.phase,U=v.photoperiod_h===0?"0/24":R?D:`${x(v.photoperiod_h,g)}/${x(24-v.photoperiod_h,g)}`,H=`${x(v.day_temp_c[0],g)}\u2013${x(v.day_temp_c[1],g)}\xB0 / ${x(v.night_temp_c[0],g)}\u2013${x(v.night_temp_c[1],g)}\xB0`,w=`${x(v.target_rh_pct[0],g)}\u2013${x(v.target_rh_pct[1],g)}%${v.akf_rh_cap_active?"*":""}`,O=v.leaf_vpd_kpa?`${x(v.leaf_vpd_kpa[0],g,2)}\u2013${x(v.leaf_vpd_kpa[1],g,2)}`:"\u2014",W=v.dli_mol_m2_d?`${x(v.dli_mol_m2_d[0],g)}\u2013${x(v.dli_mol_m2_d[1],g)}`:"\u2014",tt=R?v.ppfd_auto||v.ppfd_18h:v.ppfd_12h||v.ppfd_18h,I=tt?`${tt[0]}\u2013${tt[1]}`:"\u2014",Z=N&&o&&o.temp!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${X(o.temp,C??v.day_temp_c,1.5)}"
                          title=${C?`${h.live_target_prefix}: ${x(C[0],g,1)}\u2013${x(C[1],g,1)} \xB0C`:""}
                        >
                          ${T}: ${x(o.temp,g,1)} °C
                        </span>
                      </div>
                    `:m,at=N&&o&&o.rh!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${Number.isFinite(_.max_rh_pct)&&o.rh>Number(_.max_rh_pct)?"badge-danger":X(o.rh,_.rh_pct??v.target_rh_pct,5)}"
                        >
                          ${T}: ${x(o.rh,g,0)}%
                        </span>
                      </div>
                    `:m,kt=N&&o&&o.vpd!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${X(o.vpd,_.vpd_kpa??v.leaf_vpd_kpa,.2)}"
                        >
                          ${T}: ${x(o.vpd,g,2)} kPa
                        </span>
                      </div>
                    `:m,St=N&&o&&o.dli!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${ni(o.dli,_.dli??v.dli_mol_m2_d)}"
                        >
                          ${T}: ${x(o.dli,g,1)} mol/m²/d
                        </span>
                      </div>
                    `:m,qt=N&&o&&o.ppfd!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${X(o.ppfd,_.ppfd??tt,100)}"
                        >
                          ${T}: ${Math.round(o.ppfd)}
                        </span>
                      </div>
                    `:m;return p`
                <tr class=${z?"row-active":""}>
                  <td>
                    <strong>${j}</strong>
                    ${z?p` <span class="badge badge-ok">${k}</span>`:m}
                  </td>
                  <td><code>${U}</code></td>
                  <td>${H}${Z}</td>
                  <td>${w}${at}</td>
                  <td>${O}${kt}</td>
                  <td>${W}${St}</td>
                  <td>${I}${qt}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${si(l,o,h,g)}
      ${F?p`<div class="hint" style="margin-top: 6px;">${h.targets_akf_note}</div>`:m}

      <div class="panel-title" style="margin-top: 16px;">${h.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${bt(K)}</div>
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
            ${s.map(v=>{let E=y?y.filter(O=>Array.isArray(O.substrates)&&O.substrates.includes(v.substrate)).map(O=>O.name):[],z=y?E.length>0:v.substrate===f,N=L&&E.length>0?`${h.active_badge} \xB7 ${E.join(", ")}`:h.active_badge,k=v.names?.[r]||v.names?.en||v.substrate,j=v.i18n?.[r]||v.i18n?.en||{},U=j.ec_veg||"",H=j.ec_flower||"",w=U===H?U:`${U} / ${H}`;return p`
                <tr class=${z?"row-active":""}>
                  <td>
                    <strong>${k}</strong>
                    ${z?p` <span class="badge badge-ok">${N}</span>`:m}
                  </td>
                  <td>
                    ${x(v.veg_vwc_pct[0],g)}–${x(v.veg_vwc_pct[1],g)}% /
                    ${x(v.flower_vwc_pct[0],g)}–${x(v.flower_vwc_pct[1],g)}%
                  </td>
                  <td>${v.pulse_seconds}s / ${v.soak_minutes}m</td>
                  <td><code>${j.ph_range||""}</code></td>
                  <td><code>${w}</code></td>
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
          ${h.drying_checklist_items.map(v=>p`<li>${v}</li>`)}
        </ul>
      </div>
    </div>
  `}var Ei="https://github.com/manndreas/kraut-control/blob/main/docs/guide",dn="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",pn="/kraut_control_static/field_guide_locale",un=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",Rt=new Map,Ze=new Map,Ri="kraut_control_field_guide_state_v1",Di=["diagnostics","ai_check","calculators","targets","chapters","setup"];function Qe(a){return a.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var Xe=class extends V{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._restoredTabFromSession=!1;this._aiStateByTent={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._hydrateSeq=0;this._failedLocaleKeys=new Set;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._calcKind="dli",this._handbookMode="chapters",this._glossaryCategoryIdx=null,this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._restoreSessionState()}static{this.styles=[it,It,xt,ut,li]}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_calcKind:{state:!0},_handbookMode:{state:!0},_glossaryCategoryIdx:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_sessionStorageKey(){let t=String(this._rawConfig.growbox||"").trim();return t?`${Ri}:${Qe(t)}`:Ri}_restoreSessionState(){try{let e=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(this._sessionStorageKey());if(!e)return;let i=JSON.parse(e);if(!i||typeof i!="object")return;if(typeof i.tab=="string"&&Di.includes(i.tab)&&(this._tab=i.tab,this._restoredTabFromSession=!0),typeof i.calcKind=="string"&&Ve.includes(i.calcKind)&&(this._calcKind=i.calcKind),(i.handbookMode==="chapters"||i.handbookMode==="glossary")&&(this._handbookMode=i.handbookMode),(i.glossaryCategoryIdx===null||typeof i.glossaryCategoryIdx=="number"&&Number.isInteger(i.glossaryCategoryIdx)&&i.glossaryCategoryIdx>=0)&&(this._glossaryCategoryIdx=i.glossaryCategoryIdx),typeof i.selectedTentIdx=="number"&&Number.isInteger(i.selectedTentIdx)&&i.selectedTentIdx>=0&&(this._selectedTentIdx=i.selectedTentIdx),typeof i.zoneId=="string"&&i.zoneId&&(this._zoneId=i.zoneId),typeof i.symptomId=="string"&&i.symptomId&&(this._symptomId=i.symptomId),typeof i.search=="string"&&(this._search=i.search),i.langManual&&typeof i.lang=="string"&&i.lang&&(this._lang=i.lang,this._langManual=!0),i.geneticsManual&&(i.genetics==="photoperiod"||i.genetics==="autoflower")&&(this._genetics=i.genetics,this._geneticsManual=!0),(i.dliMode==="ppfd_to_dli"||i.dliMode==="dli_to_ppfd")&&(this._dliMode=i.dliMode),(i.phaseChartMetric==="vpd"||i.phaseChartMetric==="temp"||i.phaseChartMetric==="rh"||i.phaseChartMetric==="dli")&&(this._phaseChartMetric=i.phaseChartMetric),typeof i.calcDirty=="boolean"&&(this._calcDirty=i.calcDirty),this._calcDirty){let n=s=>{let l=i[s];return typeof l=="number"&&Number.isFinite(l)?l:null};this._ppfd=n("_ppfd")??this._ppfd,this._targetDli=n("_targetDli")??this._targetDli,this._hours=n("_hours")??this._hours,this._airTemp=n("_airTemp")??this._airTemp,this._rh=n("_rh")??this._rh,this._leafOffset=n("_leafOffset")??this._leafOffset,this._nightTemp=n("_nightTemp")??this._nightTemp,this._roomTemp=n("_roomTemp")??this._roomTemp,this._roomRh=n("_roomRh")??this._roomRh,this._ecVal=n("_ecVal")??this._ecVal,this._tapEc=n("_tapEc")??this._tapEc,this._baseEc=n("_baseEc")??this._baseEc,this._mixLiters=n("_mixLiters")??this._mixLiters}if(i.aiStateByTent&&typeof i.aiStateByTent=="object"){for(let[n,s]of Object.entries(i.aiStateByTent))if(s&&typeof s=="object"){let l=s;this._aiStateByTent[n]={focus:typeof l.focus=="string"?l.focus:"",busy:!1,result:l.result??null,error:typeof l.error=="string"?l.error:null,selectedSections:Array.isArray(l.selectedSections)?l.selectedSections.filter(o=>typeof o=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let t=typeof window<"u"?window.sessionStorage:null;if(!t?.setItem)return;let e={};for(let[n,s]of Object.entries(this._aiStateByTent))e[n]={focus:s.focus||"",result:s.result??null,error:s.error??null,selectedSections:s.selectedSections?[...s.selectedSections]:null};let i={tab:this._tab,calcKind:this._calcKind,handbookMode:this._handbookMode,glossaryCategoryIdx:this._glossaryCategoryIdx,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:e,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};t.setItem(this._sessionStorageKey(),JSON.stringify(i))}catch{}}_aiState(t){let e=t?.entry_id||t?.name||"default";return this._aiStateByTent[e]||(this._aiStateByTent[e]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[e]}_availableAiSections(t){return Array.isArray(t.ai_sections)&&t.ai_sections.length>0?t.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(t,e){let i=this._aiState(t),n=this._availableAiSections(t),s=new Set(i.selectedSections!==null?i.selectedSections:n);s.has(e)?s.delete(e):s.add(e);let l=n.filter(o=>s.has(o));i.selectedSections=l.length===n.length?null:l,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(t,e){let i=this._aiState(t),n=Math.max(0,3-i.photos.length);if(n===0)return;let s=Array.from(e).slice(0,n),l=this._localeData()?.ui;for(let o of s){if(i.photos.length>=3)break;try{let c=await ti(o);if(i.photos.length>=3)break;i.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:o.name||"photo.jpg",previewUrl:c.previewUrl,base64:c.base64,mimeType:c.mimeType}),i.error=null}catch(c){let u=B(c);i.error=`${l?.ai_photo_error||"Could not attach photo:"} ${u}`}}this._aiRev+=1}_removeAiPhoto(t,e){let i=this._aiState(t);i.busy||(i.photos=i.photos.filter(n=>n.id!==e),this._aiRev+=1)}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(t=>String(t).trim().toLowerCase()):["en","de"]}_normalizeLang(t){let e=this._availableLocales(),i=String(t||"en").trim().toLowerCase().replace("_","-").split("-")[0];return e.includes(i)?i:e[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||pn).replace(/\/+$/,"")}_localeCacheKey(t){return`${this._localeBaseUrl()}|${t}`}_localeData(){return Rt.get(this._localeCacheKey(this._lang))||(this._loadedLang?Rt.get(this._localeCacheKey(this._loadedLang)):null)||Rt.get(this._localeCacheKey("en"))||null}_ensureLocale(t,e=!1){let i=this._localeCacheKey(t);if(Rt.has(i)){this._loadedLang=t,this._localeError=null,this._failedLocaleKeys.delete(i);return}if(!e&&this._failedLocaleKeys.has(i))return;this._failedLocaleKeys.delete(i);let n=Ze.get(i);if(!n){let s=this._localeBaseUrl(),l=async o=>{let c=`${s}/${encodeURIComponent(o)}.json${un}`,u=await fetch(c);if(!u.ok)throw new Error(`HTTP ${u.status} (${o}.json)`);return await u.json()};n=(async()=>{try{let o=await l(t);return Rt.set(i,o),o}catch(o){if(t!=="en"){let c=await l("en");return Rt.set(this._localeCacheKey("en"),c),c}throw o}finally{Ze.delete(i)}})(),Ze.set(i,n)}n.then(()=>{this._localeError=null,this._failedLocaleKeys.delete(i),this._lang===t&&(this._loadedLang=Rt.has(i)?t:"en"),this.requestUpdate()}).catch(s=>{this._failedLocaleKeys.add(i),this._localeError=B(s),this.requestUpdate()})}_needsConfigHydration(t){let e=Array.isArray(t.tent_contexts)&&t.tent_contexts.length>0,i=Array.isArray(t.phases)&&t.phases.length>0;return!e&&!i}_applyEffectiveConfig(t){if(this._config=t,!this._langManual&&t.language&&(this._lang=this._normalizeLang(t.language)),t.initial_tab&&Di.includes(t.initial_tab)&&t.initial_tab===this._rawConfig.initial_tab&&(!this._restoredTabFromSession||t.initial_tab!=="diagnostics")&&(this._tab=t.initial_tab),typeof t.growbox=="string"&&t.growbox.trim()){let i=Qe(t.growbox),s=this._tentContexts().findIndex(l=>l.entry_id===t.growbox||Qe(l.name||"")===i);s>=0&&(this._selectedTentIdx=s)}let e=this._activeTent();if(!this._geneticsManual){let i=e?.genetics||t.active_genetics;i&&(this._genetics=i==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrated)return;let t=++this._hydrateSeq;this._hydrating=!0;try{let e={type:"kraut_control/field_guide_config"},i=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof i=="string"&&i.trim()&&(e.language=i.trim()),this._rawConfig.growbox&&(e.growbox=this._rawConfig.growbox);let n=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;if(this._hydrated=!0,n&&typeof n=="object"){let s={...n,...this._rawConfig,phases:this._rawConfig.phases??n.phases,substrates:this._rawConfig.substrates??n.substrates,tent_contexts:this._rawConfig.tent_contexts??n.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??n.setup_advisor,active_entries:this._rawConfig.active_entries??n.active_entries,live_telemetry:this._rawConfig.live_telemetry??n.live_telemetry};this._applyEffectiveConfig(s),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{if(t!==this._hydrateSeq)return;this._hydrated=!0}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}setConfig(t){let e=String(this._rawConfig.growbox||"").trim();this._rawConfig=t||{},String(this._rawConfig.growbox||"").trim()!==e&&(this._restoredTabFromSession=!1,this._restoreSessionState()),this._hydrateSeq+=1,this._hydrating=!1,this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(t){if(!t?.states)return"";let e=[];for(let i of this._tentContexts()){let n=i.entities;if(!n)continue;let s=[n.status,n.phase,n.temp,n.rh,n.vpd,n.dp_spread,n.condensation_risk,n.dli,n.ppfd,n.drying_eq,n.room_temp,n.room_rh];for(let l of n.zones||[])s.push(l.vwc,l.ec,l.ph,l.water_temp);for(let l of n.jars||[])s.push(l.rh);for(let l of s){if(!l)continue;let o=t.states[l],c=l===n.status?String(o?.attributes?.is_lights_on??""):"";e.push(`${l}=${o?.state??""}:${c}`)}}return e.join("|")}set hass(t){if(this._hass=t,!this._hydrated&&t&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&t){let i=t.locale?.language||t.language;if(i){let n=this._normalizeLang(i);if(n!==this._lang){this._lang=n,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(t);return}}}let e=this._computeLiveSignature(t);e!==this._lastLiveSig&&(this._lastLiveSig=e,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let t=this._tentContexts();if(!t.length)return null;let e=this._selectedTentIdx>=t.length||this._selectedTentIdx<0?0:this._selectedTentIdx;return t[e]}_readLive(t){return ai(t,this._hass)}_docsUrl(t){let i=this._localeData()?.docs_lang||this._lang,n=String(this._config.docs_base_url||Ei).replace(/\/+$/,"");return`${/^https?:\/\//i.test(n)?n:Ei}/${i}/${t}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:Jr}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:Zr}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(t=>({name:t.name,phase:t.phase,live:this._readLive(t)}))}_allLiveZones(){let t=this._tentContexts(),e=t.length>=2,i=[];for(let n of t){let s=this._readLive(n);for(let l of s?.zones||[])i.push({...l,label:e&&n.name?`${n.name} \xB7 ${l.name}`:l.name})}return i}_hasReadableLiveValues(t){let e=t?this._readLive(t):null,i=this._config.live_telemetry||{};return[e?.temp??i.air_temp_c,e?.rh??i.rh_pct,e?.ppfd??i.ppfd,e?.roomTemp??i.room_temp_c,e?.roomRh??i.room_rh_pct].some(s=>typeof s=="number"&&Number.isFinite(s))}_hasAiTask(){return this._tentContexts().some(t=>!!(t.ai_task_entity&&t.entities?.status))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){let t=["diagnostics"];return this._hasAiTask()&&t.push("ai_check"),t.push("calculators","targets"),this._hasSetupAdvisor()&&t.push("setup"),t.push("chapters"),t}_activeSymptom(t){let e=Array.isArray(t.triage_zones)?t.triage_zones:[],i=e.find(s=>s.id===this._zoneId)||e[0];if(!i)return null;let n=Array.isArray(i.symptoms)?i.symptoms:[];return n.find(s=>s.id===this._symptomId)||n[0]||null}_askAiAboutSymptom(t){let e=this._activeTent(),i=this._localeData();!e||!i||(this._aiState(e).focus=Ye(t,i.ui),this._tab="ai_check",this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let n=this.shadowRoot?.getElementById("in-ai-focus");n&&typeof n.focus=="function"&&n.focus()}))}_syncLiveIntoCalculators(){let t=this._activeTent(),e=t?this._readLive(t):null,i=this._config.live_telemetry||{},n=(o,c,u,d)=>{let h=Math.round(o/d)*d;return Math.min(u,Math.max(c,Number(h.toFixed(2))))},s=!1,l=(o,c,u,d,h,g)=>{if(typeof c!="number"||!Number.isFinite(c))return;let b=n(c,u,d,h);o!==b&&(g(b),s=!0)};return l(this._airTemp,e?.temp??i.air_temp_c,14,34,.5,o=>{this._airTemp=o}),l(this._rh,e?.rh??i.rh_pct,30,85,1,o=>{this._rh=o}),l(this._leafOffset,e?.leafOffset??i.leaf_offset_c,-3,1,.5,o=>{this._leafOffset=o}),l(this._ppfd,e?.ppfd??i.ppfd,100,1400,10,o=>{this._ppfd=o}),l(this._hours,e?.hoursOn??i.hours_on,6,24,1,o=>{this._hours=o}),l(this._roomTemp,e?.roomTemp??i.room_temp_c,12,30,.5,o=>{this._roomTemp=o}),l(this._roomRh,e?.roomRh??i.room_rh_pct,25,85,1,o=>{this._roomRh=o}),s}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(t,e){switch(t){case"ppfd":this._ppfd=e;break;case"targetDli":this._targetDli=e;break;case"hours":this._hours=e;break;case"airTemp":this._airTemp=e;break;case"rh":this._rh=e;break;case"leafOffset":this._leafOffset=e;break;case"nightTemp":this._nightTemp=e;break;case"roomTemp":this._roomTemp=e;break;case"roomRh":this._roomRh=e;break;case"ecVal":this._ecVal=e;break;case"tapEc":this._tapEc=e;break;case"baseEc":this._baseEc=e;break;case"mixLiters":this._mixLiters=e;break}this._calcDirty=!0,this._persistSessionState()}async _runAiCheck(){let t=this._activeTent();if(!t||!t.entities?.status||!this._hass)return;let e=this._aiState(t);if(e.busy)return;let i=[...e.photos],n=new Set(i.map(s=>s.id));e.busy=!0,e.error=null,this._aiRev+=1;try{let s=[];for(let c of i){let u=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:c.base64});u?.media_content_id&&s.push({media_content_id:u.media_content_id,media_content_type:u.media_content_type||c.mimeType})}let l={};if(e.focus.trim()&&(l.focus=e.focus.trim()),e.selectedSections!==null){let c=this._availableAiSections(t),u=new Set(e.selectedSections),d=c.filter(h=>u.has(h));l.include_sections=d,l.include_statistics=d.includes("statistics"),c.includes("camera")&&(l.include_camera=d.includes("camera"))}s.length>0&&(l.attachments=s);let o=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:t.entities.status},service_data:l,return_response:!0});e.result=o?.response||o||null,e.photos=e.photos.filter(c=>!n.has(c.id))}catch(s){e.error=B(s)}finally{e.busy=!1,this._persistSessionState(),this._aiRev+=1}}_onTabKeydown(t){let i=t.currentTarget?.getAttribute("data-tab");if(!i)return;let n=this._tabKeys(),s=n.indexOf(i);if(s<0)return;let l=-1;if(t.key==="ArrowRight"?l=(s+1)%n.length:t.key==="ArrowLeft"?l=(s-1+n.length)%n.length:t.key==="Home"?l=0:t.key==="End"&&(l=n.length-1),l<0)return;t.preventDefault();let o=n[l];this._tab=o,this._persistSessionState(),this.updateComplete.then(()=>{let c=this.shadowRoot?.getElementById(`tab-${o}`);c instanceof HTMLElement&&c.focus()})}_onTentSelectChange(t){let e=t.target;if(!e)return;let i=Number(e.value);if(!Number.isInteger(i)||i<0)return;this._selectedTentIdx=i,this._calcDirty=!1;let n=this._activeTent();!this._geneticsManual&&n?.genetics&&(this._genetics=n.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}willUpdate(){let t=this._tentContexts();t.length>0&&(this._selectedTentIdx>=t.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0);let e=this._localeData();if(!e){this._ensureLocale(this._lang);return}let i=e.triage_zones||[];if(i.length>0){let n=i.find(l=>l.id===this._zoneId)||i[0];n.id!==this._zoneId&&(this._zoneId=n.id);let s=n.symptoms||[];s.length>0&&!s.some(l=>l.id===this._symptomId)&&(this._symptomId=s[0].id)}this._tab==="calculators"&&!this._calcDirty&&this._syncLiveIntoCalculators()}render(){this._liveTick,this._aiRev;let t=this._localeData();if(!t)return this._localeError?p`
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
        `:p`<ha-card><div class="hint">Loading Kraut Field Guide…</div></ha-card>`;let e=this._lang,i=t.ui,n=this._tabKeys(),s=n.includes(this._tab)?this._tab:"diagnostics",l=this._activeTent(),o=this._readLive(l),c=m;if(s==="diagnostics"){let d=!!(l?.ai_task_entity&&l.entities?.status);c=Mi({loc:t,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:g=>this._docsUrl(g),activeCtx:l,live:o,canAskAi:d,callbacks:{onSelectZone:(g,b)=>{this._zoneId=g,this._symptomId=b,this._persistSessionState()},onSelectSymptom:g=>{this._symptomId=g,this._persistSessionState()},onAskAiAboutSymptom:g=>{this._askAiAboutSymptom(g)}}}).template}else s==="ai_check"?c=ui({loc:t,activeCtx:l,aiState:l?this._aiState(l):null,activeSymptom:this._activeSymptom(t),callbacks:{onAiFocusInput:d=>{let h=this._activeTent();h&&(this._aiState(h).focus=d,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:d=>{let h=this._activeTent();h&&(this._aiState(h).focus=d,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let g=this.shadowRoot?.getElementById("in-ai-focus");g&&typeof g.focus=="function"&&g.focus()}))},onToggleAiSection:d=>{let h=this._activeTent();h&&this._toggleAiSection(h,d)},onAddAiPhotos:d=>{let h=this._activeTent();h&&this._addAiPhotos(h,d)},onRemoveAiPhoto:d=>{let h=this._activeTent();h&&this._removeAiPhoto(h,d)},onRunAiCheck:()=>{this._runAiCheck()}}}):s==="calculators"?c=vi({loc:t,calcKind:this._calcKind,inputs:this._calcInputs(),activeCtx:l,hasLive:this._hasReadableLiveValues(l),calcDirty:this._calcDirty,live:o,callbacks:{onSelectCalcKind:d=>{this._calcKind=d,this._persistSessionState()},onSliderInput:(d,h)=>this._setCalcSliderValue(d,h),onSelectDliMode:d=>{this._dliMode=d,this._persistSessionState()},onSelectHoursPreset:d=>{this._hours=d,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}}):s==="targets"?c=Ai({loc:t,lang:e,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:l,live:o,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:d=>{this._phaseChartMetric=d,this._persistSessionState()},onSelectGenetics:d=>{this._genetics=d,this._geneticsManual=!0,this._persistSessionState()}}}):s==="setup"?c=Li({loc:t,lang:e,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||dn,docsUrl:d=>this._docsUrl(d),callbacks:{onScrollToRecommendation:d=>{this.shadowRoot?.getElementById(d)?.scrollIntoView?.({behavior:"smooth",block:"center"})}}}):c=ki({loc:t,handbookMode:this._handbookMode,search:this._search,glossaryCategoryIdx:this._glossaryCategoryIdx,docsUrl:d=>this._docsUrl(d),callbacks:{onSelectHandbookMode:d=>{this._handbookMode=d,this._persistSessionState()},onSearchInput:d=>{this._search=d,this._persistSessionState()},onSelectGlossaryCategory:d=>{this._glossaryCategoryIdx=d,this._persistSessionState()}}});let u=this._tentContexts();return p`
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
                `:m}
            <div
              class="lang-switch"
              role="group"
              aria-label=${i.lang_selector_label||"Language"}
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
          ${n.map(d=>{let h=s===d;return p`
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
          id=${`panel-${s}`}
          role="tabpanel"
          aria-labelledby=${`tab-${s}`}
        >
          ${c}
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
    `}};J("kraut-control-field-guide-card",Xe);rt({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var tr=class extends V{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[it,q`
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
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return st(this._hass,this._config.language)}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",i=this._config.entity||"",n=this._hass?.states,s=this._data?.phase_entity_id||i,l=this._data?.status_entity_id||"",o=s&&n?n[s]?.state??"":"",c=l&&n?String(n[l]?.attributes?.phase??""):"";return`${t}|${e}|${i}|${o}|${c}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let n=await this._hass.callWS(i);if(e!==this._fetchSeq)return;this._data=n,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(e!==this._fetchSeq)return;this._error=B(i),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return p`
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
      `;let t=this._data,e=this._config.show_header!==!1,i=Array.isArray(t.deviations)?t.deviations:[],n=Array.isArray(t.tips)?t.tips:[],s=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return p`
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

        ${i.length>0?p`
              <div class="pt-deviations">
                <em>${t.deviates_label}:</em>
                ${i.map((l,o)=>p`
                    ${o>0?" \xB7 ":" "}
                    ${l.label} <code>${l.configured}</code>
                    (${t.rec_short} <code>${l.recommended}</code>,
                    ${l.source})
                  `)}
              </div>
            `:m}

        <ul class="pt-list">
          ${n.map(l=>p`<li>${l}</li>`)}
          ${s.map(l=>p`
              <li>
                <strong>
                  ${l.label} (${l.name}, VWC <code>${l.vwc_band}%</code>):
                </strong>
                ${l.tip}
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
    `}};J("kraut-control-phase-tip-card",tr);rt({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});function Ht(a,r){if(!Number.isFinite(r)||r<=0)return[];let t=(a%1440+1440)%1440;if(r>=1440)return[{startMin:0,endMin:1440}];let e=t+r;return e<=1440?[{startMin:t,endMin:e}]:[{startMin:t,endMin:1440},{startMin:0,endMin:e-1440}]}function Pi(a,r){let t=(a%1440+1440)%1440,e=(r%1440+1440)%1440,i=t===e?1440:(e-t+1440)%1440;return Ht(t,i)}function ji(a){let r=a.mode??"normal",t=a.quiet_hours_enabled?Pi(a.quiet_hours_start_minutes??1320,a.quiet_hours_end_minutes??420):[];if(r==="continuous_dark")return{litSegments:[],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};if(r==="continuous_light")return{litSegments:[{startMin:0,endMin:1440}],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};let e=a.lights_on_minutes??360,n=Math.max(0,Math.min(24,a.hours_on??18))*60,s=Ht(e,n),l=Math.min(n/2,Math.max(0,a.sunrise_ramp_minutes??0)),o=Math.min(n/2,Math.max(0,a.sunset_ramp_minutes??0)),c=Math.min(n,Math.max(0,a.pre_dark_purge_minutes??0)),u=a.is_dimmable&&l>0?Ht(e,l):[],d=a.is_dimmable&&o>0?Ht(e+n-o,o):[],h=c>0?Ht(e+n-c,c):[];return{litSegments:s,sunriseSegments:u,sunsetSegments:d,purgeSegments:h,quietSegments:t}}function Ii(a){let r=Math.max(0,Math.round(a)),t=Math.floor(r/60),e=r%60;return t<=0?`${e} min`:e===0?`${t} h`:`${t} h ${e} min`}function Fi(a,r,t){let e=a.server_local_minutes??0,i=typeof t=="number"&&Number.isFinite(t)?t:a.server_now_utc?Date.parse(a.server_now_utc):Number.NaN;if(!Number.isFinite(i))return(e%1440+1440)%1440;let n=Math.max(0,(r-i)/6e4);return((e+n)%1440+1440)%1440}function Ni(a,r){if(a.mode!=="normal")return null;if(a.next_transition_utc){let t=Date.parse(a.next_transition_utc);if(Number.isFinite(t))return Math.max(0,(t-r)/6e4)}return a.minutes_until_transition??null}function lt(a){return 4+Math.max(0,Math.min(1440,a))/1440*592}function $t(a){let r=(Math.floor(a)%1440+1440)%1440,t=String(Math.floor(r/60)).padStart(2,"0"),e=String(r%60).padStart(2,"0");return`${t}:${e}`}function Oi(a,r){let t=e=>Number.isInteger(e)?String(e):String(Number(e.toFixed(1)));return`${t(a)}/${t(r)}`}function zi(a){let r=t=>{if(t.length===0)return"";let e=t[0],i=t[t.length-1];return`${$t(e.startMin)}\u2013${$t(i.endMin)}`};return[r(a.sunriseSegments),r(a.sunsetSegments)].filter(Boolean).join(" \xB7 ")}function Ui(a,r){let t=String(a||"").trim().toLowerCase();return t?t==="autoflower"?r?.genetics_autoflower??"Autoflower":t==="photoperiod"?r?.genetics_photoperiod??"Photoperiod":a?String(a):null:null}function Ki(a){if(!a.has_grow_light)return null;let r=a.labels??{},t=typeof a.actual_light_is_on=="boolean"?a.actual_light_is_on:!!a.is_lights_on,i=[t?r.state_on??"On":r.state_off??"Off"];if(t&&a.is_dimmable&&typeof a.current_light_pct=="number"&&Number.isFinite(a.current_light_pct)&&a.current_light_pct>0&&i.push(`${Math.round(a.current_light_pct)}%`),typeof a.current_light_power_w=="number"&&Number.isFinite(a.current_light_power_w)&&(t||a.current_light_power_w>=.5)){let n=a.current_light_power_w>=10?Math.round(a.current_light_power_w).toString():a.current_light_power_w.toFixed(1);i.push(`${n} W`)}return{isOn:t,text:i.join(" \xB7 ")}}var Hi=q`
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
  .lc-header-badges {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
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
  .lc-genetics-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: color-mix(in srgb, #10b981 12%, transparent);
    border: 1px solid color-mix(in srgb, #10b981 36%, transparent);
    color: var(--primary-text-color);
  }
  .lc-genetics-badge.is-auto {
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
  }
  .lc-genetics-badge ha-icon,
  .lc-chip.is-genetics ha-icon {
    --mdc-icon-size: 14px;
  }
  .lc-chip.is-genetics {
    background: color-mix(in srgb, #10b981 12%, transparent);
    border-color: color-mix(in srgb, #10b981 36%, transparent);
    color: var(--primary-text-color);
  }
  .lc-chip.is-genetics.is-auto {
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
    border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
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
    color: color-mix(
      in srgb,
      var(--warning-color, #d97706) 72%,
      var(--primary-text-color)
    );
  }
  .lc-phase-pill.is-dark {
    color: color-mix(
      in srgb,
      var(--info-color, #5c6bc0) 68%,
      var(--primary-text-color)
    );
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
`;var er=class extends V{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._fetchedAtMs=null;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._nowMs=Date.now()}static{this.styles=[it,Hi]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-light-cycle-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{if(this._nowMs=Date.now(),this._data?.next_transition_utc){let t=Date.parse(this._data.next_transition_utc);Number.isFinite(t)&&this._nowMs>=t+2e3&&(this._lastFetchKey="",this._maybeRefresh())}},3e4),_t(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return st(this._hass,this._config.language)}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",i=this._config.entity||"",n=this._hass?.states,s=this._data?.phase_entity_id||"",l=this._data?.status_entity_id||i,o=this._data?.next_transition_entity_id||"",c=this._data?.quiet_hours_entity_id||"",u=this._data?.grow_light_entity_id||"",d=this._data?.light_power_sensor_entity_id||"",h=s&&n?n[s]?.state??"":"",g=l&&n?n[l]?.state??"":"",b=l&&n?String(n[l]?.attributes?.is_lights_on??""):"",f=o&&n?n[o]?.state??"":"",y=c&&n?n[c]?.state??"":"",L=u&&n?n[u]?.state??"":"",M=d&&n?n[d]?.state:void 0,R=de(M);return`${t}|${e}|${i}|${h}|${g}|${b}|${f}|${y}|${L}|${R}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/light_cycle",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let n=await this._hass.callWS(i);if(e!==this._fetchSeq)return;this._data=n;let s=Date.now();this._fetchedAtMs=s,this._nowMs=s,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(i){if(e!==this._fetchSeq)return;this._error=B(i),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_renderTimelineSvg(t,e,i){let n=`lc-clip-${t.entry_id||"default"}`,s=lt(i),l=Math.max(0,Math.min(100,i/1440*100)),o=$t(i),c=l<8?"is-start":l>92?"is-end":"",u=this._lbl("ramp_label","Sunrise/Sunset ramp");return p`
      <div class="lc-timeline">
        <div class="lc-now-track" aria-hidden="true">
          <span
            class="lc-now-lbl ${c}"
            style="left:${l.toFixed(2)}%"
          >
            ${o}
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
              <clipPath id="${n}">
                <rect
                  x="${4}"
                  y="${7}"
                  width="${592}"
                  height="${26}"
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
            <g clip-path="url(#${n})">
              <rect
                x="${4}"
                y="${7}"
                width="${592}"
                height="${26}"
                fill="#263159"
              ></rect>

              <!-- Lit segments (supports overnight wrap) -->
              ${e.litSegments.map(d=>{let h=lt(d.startMin),g=Math.max(1,lt(d.endMin)-h);return Q`<rect x="${h}" y="${7}" width="${g}" height="${26}" fill="url(#lc-lit-grad)"></rect>`})}

              <!-- Sunrise ramp overlay (enforces visual minimum width for 15-20 min ramps, W-08) -->
              ${e.sunriseSegments.map(d=>{let h=lt(d.startMin),g=lt(d.endMin)-h,b=596-h,f=Math.min(b,Math.max(18,g)),y=`${$t(d.startMin)}\u2013${$t(d.endMin)}`;return Q`<rect x="${h}" y="${7}" width="${f}" height="${26}" fill="url(#lc-sunrise-grad)"><title>${u}: ${y}</title></rect>`})}

              <!-- Sunset ramp overlay -->
              ${e.sunsetSegments.map(d=>{let h=lt(d.endMin),g=h-lt(d.startMin),b=h-4,f=Math.min(b,Math.max(18,g)),y=Math.max(4,h-f),L=`${$t(d.startMin)}\u2013${$t(d.endMin)}`;return Q`<rect x="${y}" y="${7}" width="${f}" height="${26}" fill="url(#lc-sunset-grad)"><title>${u}: ${L}</title></rect>`})}

              <!-- Pre-Dark Purge band (top ribbon before lights-off) -->
              ${e.purgeSegments.map(d=>{let h=lt(d.startMin),g=Math.max(4,lt(d.endMin)-h);return Q`<rect x="${h}" y="${7}" width="${g}" height="6" fill="#00acc1" fill-opacity="0.95"></rect>`})}

              <!-- Quiet hours overlay (bottom ribbon) -->
              ${e.quietSegments.map(d=>{let h=lt(d.startMin),g=Math.max(3,lt(d.endMin)-h);return Q`<rect x="${h}" y="${28}" width="${g}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`})}
            </g>

            <!-- Subtle outer border -->
            <rect
              x="${4}"
              y="${7}"
              width="${592}"
              height="${26}"
              rx="7"
              ry="7"
              fill="none"
              stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
              stroke-width="1"
            ></rect>

            <!-- Hour grid ticks -->
            ${[0,360,720,1080,1440].map(d=>{let h=lt(d);return Q`
                <line x1="${h}" y1="${33}" x2="${h}" y2="${38}" stroke="var(--divider-color, rgba(127, 127, 127, 0.55))" stroke-width="1"></line>
              `})}

            <!-- Live wall-clock marker -->
            <line
              x1="${s}"
              y1="${4}"
              x2="${s}"
              y2="${37}"
              stroke="var(--primary-text-color, #111)"
              stroke-width="2"
            ></line>
            <circle
              cx="${s}"
              cy="${4}"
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
      `;let t=this._data,e=this._config.show_header!==!1,i=t.mode??"normal",n=ji(t),s=Fi(t,this._nowMs,this._fetchedAtMs),l=Oi(t.hours_on??0,t.hours_off??24),o=Ni(t,this._nowMs),c,u=m;if(i==="continuous_dark")c=`\u{1F319} ${this._lbl("continuous_dark","Continuous dark (0/24) \u2014 no scheduled switch")}`;else if(i==="continuous_light")c=`\u2600\uFE0F ${this._lbl("continuous_light","Continuous light (24/0) \u2014 no scheduled switch")}`;else{let R=!!t.is_lights_on,$=R?`\u2600\uFE0F ${this._lbl("day_period","Day period")}`:t.dark_period_light_leak_guard?`\u{1F6E1}\uFE0F ${this._lbl("dark_period_protected","Dark period protected")}`:`\u{1F319} ${this._lbl("dark_period","Dark period")}`,S=R&&t.is_dimmable&&typeof t.current_light_pct=="number"&&t.current_light_pct>0?` \xB7 ${Math.round(t.current_light_pct)}%`:"";c=`${$} (${l})${S}`;let D=t.next_transition_local||(t.next_transition_action==="off"?t.lights_off_time:t.lights_on_time)||"";if(D){let F=(t.next_transition_action==="off"?this._lbl("lights_off_at","Lights off at {time}"):this._lbl("lights_on_at","Lights on at {time}")).replace("{time}",D),T=o!==null?this._lbl("in_duration","in {duration}").replace("{duration}",Ii(o)):"";u=p`
          <span class="lc-countdown">
            <strong>${F}</strong>${T?` (${T})`:""}
          </span>
        `}}let d=Math.round(t.sunrise_ramp_minutes??0),h=Math.round(t.sunset_ramp_minutes??0),g=i==="normal"&&!!t.is_dimmable&&(d>0||h>0),b=d>0&&h>0&&d!==h?`${d} / ${h} min`:`${d>0?d:h} min`,f=i==="normal"&&(t.pre_dark_purge_minutes??0)>0,y=Ki(t),L=Ui(t.genetics_type,t.labels),M=String(t.genetics_type||"").trim().toLowerCase()==="autoflower";return p`
      <ha-card>
        ${e?p`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading","24h Light Cycle")}
                </div>
                <div class="lc-header-badges">
                  ${L?p`
                        <span
                          class="lc-genetics-badge ${M?"is-auto":""}"
                          data-genetics-badge="true"
                          data-genetics-type=${String(t.genetics_type||"")}
                        >
                          <ha-icon
                            icon=${M?"mdi:sprout":"mdi:sun-clock-outline"}
                          ></ha-icon>
                          ${L}
                        </span>
                      `:m}
                  ${t.growbox?p`<span class="lc-tent-badge">${t.growbox}</span>`:m}
                </div>
              </div>
            `:m}

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${i==="continuous_light"||t.is_lights_on?"is-day":"is-dark"}"
          >
            ${c}
          </span>
          ${u}
        </div>

        ${this._renderTimelineSvg(t,n,s)}

        <div class="lc-badges">
          ${!e&&L?p`
                <span
                  class="lc-chip is-genetics ${M?"is-auto":""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(t.genetics_type||"")}
                >
                  <ha-icon
                    icon=${M?"mdi:sprout":"mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${L}
                </span>
              `:m}
          ${y?p`
                <span
                  class="lc-chip is-lamp ${y.isOn?"is-on":""}"
                >
                  <ha-icon
                    icon="${y.isOn?"mdi:lightbulb-on-outline":"mdi:lightbulb-outline"}"
                  ></ha-icon>
                  ${this._lbl("lamp_label","Lamp")}: ${y.text}
                </span>
              `:m}
          ${i==="normal"&&t.lights_on_time&&t.lights_off_time?p`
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
                  ${b}
                  <kc-tooltip
                    label=${this._lbl("ramp_label","Sunrise/Sunset ramp")}
                    text=${[zi(n),this._lbl("ramp_tooltip","Gently ramps grow-light intensity up at lights-on and down before lights-off to reduce light stress.")].filter(Boolean).join(" \u2014 ")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${f?p`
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
    `}};J("kraut-control-light-cycle-card",er);rt({type:"kraut-control-light-cycle-card",name:"KrautControl 24h Light Cycle",description:"Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",preview:!0});function rr(a,r){if(!a)return null;let t=Date.parse(a);if(!Number.isFinite(t))return null;let e=Math.max(1,Math.ceil((t-r)/6e4));if(e<60)return`${e} min`;let i=Math.floor(e/60),n=e%60;if(i<24)return n>0?`${i} h ${n} min`:`${i} h`;let s=Math.floor(i/24),l=i%24;return l>0?`${s} d ${l} h`:`${s} d`}function ir(a){switch(a){case"grow_light":return"#f59e0b";case"exhaust_fan":case"circulation_fan":case"room_ventilation":return"#06b6d4";case"humidifier":case"dehumidifier":case"irrigation_valve":return"#3b82f6";case"heater":return"#f97316";case"cooler":return"#38bdf8";case"shading_cover":return"#6366f1";case"co2_valve":return"#10b981";default:return"var(--primary-color, #03a9f4)"}}function Gi(a){if(a.is_unavailable)return{primary:a.actual_label,target:null,hint:null,diverging:!1};let r=!!(a.has_command&&a.target_label&&a.target_label!=="\u2014"),t=typeof a.is_converged=="boolean"?a.is_converged:!r||a.actual_label===a.target_label;return r&&!t&&a.actual_label!==a.target_label?{primary:a.actual_label,target:a.target_label,hint:a.target_hint??null,diverging:!0}:{primary:a.actual_label,target:null,hint:a.actual_is_on?a.target_hint??null:null,diverging:!1}}function Wi(a){let r=[],t=new Map;for(let i of a){let n=i.scope||"tent",s=t.get(n);s||(s={label:i.scope_label||n,devs:[]},t.set(n,s),r.push(n)),s.devs.push(i)}let e=r.length>1;return r.map(i=>{let n=t.get(i),s=[],l=new Map;for(let c of n.devs){let u=c.role||c.actuator_id,d=l.get(u);d||(d=[],l.set(u,d),s.push(u)),d.push(c)}let o=s.map(c=>{let u=l.get(c);if(u.length===1)return{kind:"single",device:u[0]};let d=u[0],h=!!d.reason_label&&u.every(b=>b.reason_label===d.reason_label),g=!!d.priority&&u.every(b=>b.priority===d.priority);return{kind:"group",role:c,roleLabel:d.role_label||c,icon:d.icon,devices:u,sharedReason:h?d.reason_label:null,sharedPriority:g?d.priority:null}});return{scope:i,scopeLabel:n.label,showHeading:e,items:o}})}function ar(a){switch(a){case"P0":return"prio-p0";case"P1":return"prio-p1";case"P2":return"prio-p2";case"P3":return"prio-p3";case"P4":return"prio-p4";default:return"prio-none"}}var Yi=q`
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
`;var qi=2500,gn=3e4,nr=class extends V{constructor(){super();this._hass=null;this._lastCoreWatchKey="";this._lastPowerWatchKey="";this._lastPowerRefreshMs=0;this._powerDebounceTimer=null;this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._actionError=null,this._openMenuId=null,this._openMenuMode="pause",this._busyIds=new Set,this._resumingAll=!1,this._nowMs=Date.now()}static{this.styles=[it,xt,Yi]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_actionError:{state:!0},_openMenuId:{state:!0},_openMenuMode:{state:!0},_busyIds:{state:!0},_resumingAll:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-actuators-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._nowMs=Date.now(),this._hass&&!this._loading&&Date.now()>=this._retryAfterMs&&(typeof document>"u"||!document.hidden)&&this._maybeRefresh(!0)},gn),_t(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null),this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null)}setConfig(t){this._config=t||{},this._lastCoreWatchKey="",this._lastPowerWatchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){let t=this._data?.devices?.length??3;return Math.max(3,Math.min(8,1+Math.ceil(t*.7)))}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return st(this._hass,this._config.language)}_computeCoreWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",i=this._config.entity||"",n=this._config.scope||"all",s=this._hass?.states,l=this._data?.status_entity_id||i,o=this._data?.lung_room_status_entity_id||"",c=[t,e,i,n];if(l&&s&&s[l]){let u=s[l];c.push(u?.state??"",String(u?.last_updated??""),String(u?.attributes?.reason_key??""),String(u?.attributes?.excluded_actuators_count??""),String(u?.attributes?.manual_override_active??""))}if(o&&s&&s[o]){let u=s[o];c.push(u?.state??"",String(u?.last_updated??""))}if(this._data?.devices&&s)for(let u of this._data.devices){let d=s[u.actuator_id];if(d&&c.push(`${u.actuator_id}=${d.state}:${String(d.attributes?.percentage??d.attributes?.brightness??"")}:${String(d.attributes?.hvac_action??"")}:${String(d.attributes?.temperature??"")}`),u.extract_entity_id){let h=s[u.extract_entity_id];h&&c.push(`${u.extract_entity_id}=${h.state}:${String(h.attributes?.percentage??"")}`)}}return c.join("|")}_computePowerWatchKey(){let t=this._hass?.states;if(!this._data?.devices||!t)return"";let e=[],i=new Set;for(let n of this._data.devices){let s=n.power_sensor_entity_id;if(!s||i.has(s))continue;i.add(s);let l=t[s];l&&e.push(`${s}=${de(l.state)}`)}return e.join("|")}async _maybeRefresh(t=!1){if(!this._hass||typeof this._hass.callWS!="function")return;let e=this._computeCoreWatchKey(),i=this._computePowerWatchKey(),n=e!==this._lastCoreWatchKey,s=i!==this._lastPowerWatchKey;if(!t&&!n&&!s&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;if(!t&&!n&&s&&this._data!==null){let o=Date.now(),c=o-this._lastPowerRefreshMs;if(c<qi){this._powerDebounceTimer===null&&(this._powerDebounceTimer=setTimeout(()=>{this._powerDebounceTimer=null,this._lastPowerRefreshMs=Date.now(),this._maybeRefresh(!0)},qi-c),_t(this._powerDebounceTimer));return}this._lastPowerRefreshMs=o}this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null),this._lastCoreWatchKey=e,this._lastPowerWatchKey=i;let l=++this._fetchSeq;this._loading=!0,this._error=null;try{let o={type:"kraut_control/actuator_overview",language:this._resolvedLang()};this._config.growbox&&(o.growbox=this._config.growbox),this._config.entity&&(o.entity_id=this._config.entity),this._config.scope&&(o.scope=this._config.scope);let c=await this._hass.callWS(o);if(l!==this._fetchSeq)return;this._data=c,this._nowMs=Date.now(),this._retryAfterMs=0,this._lastCoreWatchKey=this._computeCoreWatchKey(),this._lastPowerWatchKey=this._computePowerWatchKey()}catch(o){if(l!==this._fetchSeq)return;this._error=B(o),this._retryAfterMs=Date.now()+15e3}finally{l===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_openMoreInfo(t){pe(this,t)}async _callExclusionService(t,e){this._hass&&(typeof this._hass.callService=="function"?await this._hass.callService("kraut_control","set_actuator_exclusion",e,{entity_id:t}):await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"set_actuator_exclusion",service_data:e,target:{entity_id:t}}))}async _setExclusion(t,e,i,n=!1){let s=this._data?.status_entity_id||this._config.entity;if(!this._hass||!s||this._busyIds.has(t))return;let l=new Set(this._busyIds);l.add(t),this._busyIds=l,this._actionError=null,this._openMenuId=null;let o={actuator_entity_id:t,excluded:e};e&&typeof i=="number"&&(o.duration_minutes=i,n&&(o.extend=!0));try{await this._callExclusionService(s,o),e&&n&&et(this._lbl("extended_toast","Pause extended."),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(c){this._actionError=B(c)}finally{let c=new Set(this._busyIds);c.delete(t),this._busyIds=c}}async _resumeAllInScope(){let t=this._data?.status_entity_id||this._config.entity,e=this._data?.devices??[];if(!this._hass||!t||this._resumingAll)return;let i=e.filter(l=>l.excluded||l.control_state==="manual_hold").map(l=>l.actuator_id);if(i.length===0)return;this._resumingAll=!0,this._actionError=null,this._openMenuId=null;let n=new Set(this._busyIds);for(let l of i)n.add(l);this._busyIds=n;let s=0;try{for(let l of i)await this._callExclusionService(t,{actuator_entity_id:l,excluded:!1}),s+=1;s>0&&et(this._lbl("resumed_all_toast","Resumed {count} paused device(s).").replace("{count}",String(s)),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(l){this._actionError=B(l),s>0&&await this._maybeRefresh(!0)}finally{let l=new Set(this._busyIds);for(let o of i)l.delete(o);this._busyIds=l,this._resumingAll=!1}}_toggleMenu(t,e){if(this._openMenuId===t&&this._openMenuMode===e){this._openMenuId=null;return}this._openMenuId=t,this._openMenuMode=e}_renderDurationMenu(t,e){let i=this._openMenuMode==="extend";return p`
      <div class="ac-menu" data-menu-mode="${this._openMenuMode}">
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,30,i)}
        >
          ${i?this._lbl("opt_plus_30m","+30 min"):this._lbl("opt_30m","30 min")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,120,i)}
        >
          ${i?this._lbl("opt_plus_2h","+2 h"):this._lbl("opt_2h","2 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,1440,i)}
        >
          ${i?this._lbl("opt_plus_24h","+24 h"):this._lbl("opt_24h","24 h")}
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
    `}_renderDeviceRow(t,e){let i=!!e?.isSubrow,n=t.excluded,s=t.control_state==="manual_hold",l=t.control_state==="unavailable"||t.control_state==="mode_conflict",o=n||s,c=["ac-row"];i&&c.push("is-subrow"),n?c.push("is-excluded"):s?c.push("is-hold"):l&&c.push("is-fault");let u=this._busyIds.has(t.actuator_id)||this._resumingAll,d=this._openMenuId===t.actuator_id,h=d&&this._openMenuMode==="pause",g=d&&this._openMenuMode==="extend",b=["ac-icon"];l?b.push("is-fault"):o?b.push("is-paused"):t.actual_is_on||b.push("is-off");let f=["ac-dot"];l?f.push("is-fault"):o?f.push("is-paused"):t.actual_is_on&&(f.push("is-on"),t.control_state==="active"&&f.push("is-pulse"));let y=m;if(n){let F=rr(t.excluded_until,this._nowMs),T=F?this._lbl("paused_remaining","Paused \xB7 {duration}").replace("{duration}",F):this._lbl("paused_indefinite","Paused \xB7 Manual");y=p`<span class="ac-ctrl-pill">⏸ ${T}</span>`}else if(s){let F=rr(t.manual_hold_until,this._nowMs),T=F?this._lbl("hold_remaining","Hold \xB7 {duration}").replace("{duration}",F):t.control_state_label;y=p`<span class="ac-ctrl-pill">✋ ${T}</span>`}let L=Gi(t),M=typeof t.power_w=="number",R=!e?.hideSharedReason||o||l,$=!!(t.priority&&(!e?.hideSharedPrio||l)),S=this._lbl("pause_btn","Pause"),D=this._lbl("resume_btn","Resume"),A=this._lbl("extend_btn","Extend pause");return p`
      <div
        class="${c.join(" ")}"
        data-actuator-id="${t.actuator_id}"
        style="--ac-icon-color: ${ir(t.role)};"
      >
        <button
          type="button"
          class="ac-ident"
          @click=${()=>this._openMoreInfo(t.actuator_id)}
          title="${t.actuator_id}"
        >
          ${i?m:p`<ha-icon
                class="${b.join(" ")}"
                icon="${t.icon}"
              ></ha-icon>`}
          <div class="ac-ident-text">
            <div class="ac-name">${t.name}</div>
            ${i?m:p`<div class="ac-sub">${t.role_label}</div>`}
          </div>
        </button>

        <div class="ac-meta">
          <div class="ac-status-cell">
            <span class="${f.join(" ")}" aria-hidden="true"></span>
            <span class="ac-val-actual">${L.primary}</span>
            ${L.diverging&&L.target?p`
                  <span class="ac-arrow" aria-hidden="true">→</span>
                  <span class="ac-val-target">${L.target}</span>
                `:m}
            ${L.hint?p`<span class="ac-val-hint">${L.hint}</span>`:m}
          </div>

          <div class="ac-power-cell ${M?"":"is-empty"}">
            ${M?`${t.power_w} W`:"\u2014"}
          </div>

          <div class="ac-reason-cell">
            ${y}
            ${R?p`<span>${t.reason_label}</span>`:m}
          </div>

          <div class="ac-prio-cell">
            ${$?p`
                  <span class="ac-prio ${ar(t.priority)}">
                    ${t.priority}
                  </span>
                `:m}
          </div>
        </div>

        <div class="ac-actions">
          ${o?p`
                <button
                  type="button"
                  class="ac-icon-btn ac-extend-btn"
                  ?disabled=${u}
                  aria-label="${A}"
                  title="${A}"
                  aria-expanded=${g?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"extend")}
                >
                  <ha-icon icon="mdi:plus"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${u}
                  aria-label="${D}"
                  title="${D}"
                  @click=${()=>this._setExclusion(t.actuator_id,!1)}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                </button>
              `:p`
                <button
                  type="button"
                  class="ac-icon-btn ac-pause-btn"
                  ?disabled=${u}
                  aria-label="${S}"
                  title="${S}"
                  aria-expanded=${h?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"pause")}
                >
                  <ha-icon icon="mdi:pause"></ha-icon>
                </button>
              `}
        </div>

        ${d?this._renderDurationMenu(t,u):m}
      </div>
    `}_renderRoleGroup(t){let e=t.devices.some(l=>l.actual_is_on),i=t.devices.some(l=>l.control_state==="unavailable"||l.control_state==="mode_conflict"),n=t.devices.every(l=>l.excluded||l.control_state==="manual_hold"),s=["ac-icon"];return i?s.push("is-fault"):n?s.push("is-paused"):e||s.push("is-off"),p`
      <div class="ac-group" data-role-group="${t.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${ir(t.role)};"
        >
          <div class="ac-group-ident">
            <ha-icon
              class="${s.join(" ")}"
              icon="${t.icon}"
            ></ha-icon>
            <span class="ac-group-title">${t.roleLabel}</span>
            <span class="ac-group-count">${t.devices.length}</span>
          </div>
          ${t.sharedReason?p`<div class="ac-group-reason">${t.sharedReason}</div>`:m}
          ${t.sharedPriority?p`
                <div class="ac-group-prio">
                  <span class="ac-prio ${ar(t.sharedPriority)}">
                    ${t.sharedPriority}
                  </span>
                </div>
              `:m}
        </div>
        ${t.devices.map(l=>this._renderDeviceRow(l,{isSubrow:!0,hideSharedReason:!!t.sharedReason,hideSharedPrio:!!t.sharedPriority}))}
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
      `;let t=this._data,e=this._config.show_header!==!1,i=Array.isArray(t.devices)?t.devices:[],n=t.excluded_count??0,s=t.manual_hold_count??0,l=n+s,o=Wi(i);return p`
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

          ${l>0?p`
                <div class="ac-summary-bar">
                  ${n>0?p`
                        <span class="ac-badge is-amber">
                          ⏸
                          ${this._lbl("summary_excluded","{count} paused").replace("{count}",String(n))}
                        </span>
                      `:m}
                  ${s>0?p`
                        <span class="ac-badge is-amber">
                          ✋
                          ${this._lbl("summary_holds","{count} manual hold").replace("{count}",String(s))}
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

          ${n>0?p`
                <div class="ac-safety-note">
                  🛡️
                  ${this._lbl("p0_safety_note","P0 emergency cutoffs (water leak, \u2265 43 \xB0C over-temp) remain active even while paused.")}
                </div>
              `:m}

          ${this._actionError?p`<div class="ac-error" role="alert">
                ${this._actionError}
              </div>`:m}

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

                ${o.map(c=>p`
                    <div
                      class="ac-scope-section"
                      data-scope="${c.scope}"
                    >
                      ${c.showHeading?p`<div class="ac-scope-heading">
                            ${c.scopeLabel}
                          </div>`:m}
                      <div class="ac-list">
                        ${c.items.map(u=>u.kind==="group"?this._renderRoleGroup(u):this._renderDeviceRow(u.device))}
                      </div>
                    </div>
                  `)}
              `}
        </div>
      </ha-card>
    `}};J("kraut-control-actuators-card",nr);rt({type:"kraut-control-actuators-card",name:"KrautControl Regulated Devices",description:"Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0\u2013P4 priority, role grouping, and 1-click pause/extend controls.",preview:!0});var ae={note:"#607d8b",watering_feeding:"#039be5",training:"#8e24aa",defoliation:"#43a047",transplant:"#8d6e63",ipm:"#fb8c00",milestone:"#fbc02d"};function Gt(a,r){if(!a)return"";let t=Date.parse(a);if(!Number.isFinite(t))return a.slice(0,16).replace("T"," ");try{return new Intl.DateTimeFormat(r||"en",{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(t))}catch{return a.slice(0,16).replace("T"," ")}}function Wt(a){let r=[];return typeof a.canopy_temp_c=="number"&&Number.isFinite(a.canopy_temp_c)&&r.push(`${a.canopy_temp_c.toFixed(1)} \xB0C`),typeof a.canopy_rh_pct=="number"&&Number.isFinite(a.canopy_rh_pct)&&r.push(`${Math.round(a.canopy_rh_pct)}% RH`),typeof a.leaf_vpd_kpa=="number"&&Number.isFinite(a.leaf_vpd_kpa)&&r.push(`${a.leaf_vpd_kpa.toFixed(2)} kPa`),r.join(" \xB7 ")}function _e(a,r,t,e,i){if(r===null)return null;let n=s=>e===0?String(Math.round(s)):s.toFixed(e);return a!==null&&t!==null&&n(a)!==n(t)?`${n(a)}\u2013${n(t)}${i} (\xD8 ${n(r)}${i})`:`${n(r)}${i}`}var be=class{constructor(r){this._objectUrls=new Map;this._mediaExpiry=new Map;this._retriedPaths=new Set;this._fetchQueue=[];this._queuedPaths=new Set;this._inFlightPaths=new Set;this._mediaGeneration=0;this._visiblePaths=new Set;this._intersectionObserver=null;this._observedElementPaths=new WeakMap;this._host=r}teardown(){this._mediaGeneration+=1,this._fetchQueue.length=0,this._queuedPaths.clear(),this._inFlightPaths.clear(),this._retriedPaths.clear(),this._visiblePaths.clear(),this._intersectionObserver&&(this._intersectionObserver.disconnect(),this._intersectionObserver=null),this._observedElementPaths=new WeakMap,this._revokeObjectUrls()}observeOrHydrate(r){if(!this._host.isConnected()||!r?.found)return;let t=this._ensureIntersectionObserver();if(!t){this.hydratePayload(r);return}let e=this._host.getShadowRoot()?.querySelectorAll("[data-media-path]");if(e)for(let i of e){let n=i.getAttribute("data-media-path");if(!n)continue;let s=this._observedElementPaths.get(i);s!==n&&(s!==void 0&&t.unobserve(i),this._observedElementPaths.set(i,n),t.observe(i))}}hydratePayload(r){let t=new Set;for(let e of r.snapshots||[])e.image_url&&t.add(e.image_url);for(let e of r.timeline||[])e.image_url&&t.add(e.image_url);for(let e of t)this.enqueue(e)}enqueue(r,t){if(!this._host.getHass()||!this._host.isConnected()||!r)return;let e=!!t?.priority;if(!!!t?.forceRefresh&&this._isMediaFresh(r)){this._touchObjectUrl(r);return}if(!this._inFlightPaths.has(r)){if(this._queuedPaths.has(r)){if(e){let n=this._fetchQueue.indexOf(r);n>0&&(this._fetchQueue.splice(n,1),this._fetchQueue.unshift(r))}return}this._queuedPaths.add(r),e?this._fetchQueue.unshift(r):this._fetchQueue.push(r),this._drainFetchQueue()}}onImageError(r){!r||this._retriedPaths.has(r)||(this._retriedPaths.add(r),this.enqueue(r,{priority:!0,forceRefresh:!0}))}_revokeObjectUrls(){if(this._objectUrls.size===0)return;let r={...this._host.getMediaUrls()};for(let[t,e]of this._objectUrls.entries())typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(e),r[t]===e&&delete r[t],this._mediaExpiry.delete(t);this._objectUrls.clear(),this._host.setMediaUrls(r)}_isMediaFresh(r){if(!this._host.getMediaUrls()[r])return!1;let t=this._mediaExpiry.get(r);return t===void 0||Date.now()<t-2e4}_touchObjectUrl(r){let t=this._objectUrls.get(r);t!==void 0&&(this._objectUrls.delete(r),this._objectUrls.set(r,t))}_storeObjectUrl(r,t){let e=this._objectUrls.get(r);e&&(typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(e),this._objectUrls.delete(r)),this._objectUrls.set(r,t);let i={...this._host.getMediaUrls(),[r]:t},n=this._host.getProtectedPath();for(;this._objectUrls.size>64;){let s=null;for(let o of this._objectUrls.keys())if(o!==r&&o!==n&&!this._visiblePaths.has(o)){s=o;break}if(s===null){for(let o of this._objectUrls.keys())if(o!==r&&o!==n){s=o;break}}if(s===null)break;let l=this._objectUrls.get(s);this._objectUrls.delete(s),l&&typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(l),i[s]===l&&delete i[s],this._mediaExpiry.delete(s)}this._mediaExpiry.delete(r),this._retriedPaths.delete(r),this._host.setMediaUrls(i)}_ensureIntersectionObserver(){return typeof IntersectionObserver!="function"?null:(this._intersectionObserver||(this._intersectionObserver=new IntersectionObserver(r=>{for(let t of r){let e=t.target.getAttribute("data-media-path");e&&(t.isIntersecting?(this._visiblePaths.add(e),this.enqueue(e)):this._visiblePaths.delete(e))}},{root:null,rootMargin:"200px 0px"})),this._intersectionObserver)}_drainFetchQueue(){if(!(!this._host.getHass()||!this._host.isConnected()))for(;this._inFlightPaths.size<4&&this._fetchQueue.length>0;){let r=this._fetchQueue.shift();if(this._queuedPaths.delete(r),this._inFlightPaths.has(r))continue;this._inFlightPaths.add(r);let t=this._mediaGeneration;this._fetchMediaPath(r,t).finally(()=>{this._inFlightPaths.delete(r),t===this._mediaGeneration&&this._host.isConnected()&&this._drainFetchQueue()})}}async _fetchMediaPath(r,t){let e=this._host.getHass();if(!e||t!==this._mediaGeneration||!this._host.isConnected())return null;try{if(typeof e.fetchWithAuth=="function"){let i=await e.fetchWithAuth(r);if(!i.ok||t!==this._mediaGeneration||!this._host.isConnected()||typeof URL>"u"||typeof URL.createObjectURL!="function")return null;let n=await i.blob();if(t!==this._mediaGeneration||!this._host.isConnected())return null;let s=URL.createObjectURL(n);return t!==this._mediaGeneration||!this._host.isConnected()?(typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(s),null):(this._storeObjectUrl(r,s),s)}if(typeof e.callWS=="function"){let i=await e.callWS({type:"auth/sign_path",path:r,expires:300});if(t===this._mediaGeneration&&this._host.isConnected()&&i&&typeof i.path=="string"&&i.path)return this._mediaExpiry.set(r,Date.now()+300*1e3),this._retriedPaths.delete(r),this._host.setMediaUrls({...this._host.getMediaUrls(),[r]:i.path}),i.path}return null}catch{return null}}};function Vi(a){if(!a.open||!a.draft)return m;let r=a.draft,t=a.labels;return p`
    <form
      class="jr-panel"
      data-edit-run-panel="true"
      @submit=${a.onSubmit}
    >
      <div class="jr-panel-head">
        <span>${t.edit_run_btn||"Edit run"} · ${a.run.run_id}</span>
        <button
          type="button"
          class="jr-icon-btn"
          aria-label=${t.close||"Close"}
          @click=${a.onClose}
        >
          <ha-icon icon="mdi:close"></ha-icon>
        </button>
      </div>

      <div class="jr-form-grid">
        <div class="jr-field">
          <label for="jr-meta-name">${t.run_name_label||"Run name"}</label>
          <input
            id="jr-meta-name"
            class="jr-input"
            type="text"
            maxlength="120"
            .value=${r.runName}
            @input=${e=>a.onUpdateField("runName",e.target.value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-cultivar">${t.cultivar_label||"Cultivar / Strain"}</label>
          <input
            id="jr-meta-cultivar"
            class="jr-input"
            type="text"
            maxlength="120"
            .value=${r.cultivar}
            @input=${e=>a.onUpdateField("cultivar",e.target.value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-breeder">${t.breeder_label||"Breeder"}</label>
          <input
            id="jr-meta-breeder"
            class="jr-input"
            type="text"
            maxlength="120"
            .value=${r.breeder}
            @input=${e=>a.onUpdateField("breeder",e.target.value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-genetics">${t.genetics_label||"Genetics"}</label>
          <select
            id="jr-meta-genetics"
            class="kc-select"
            .value=${r.geneticsType}
            @change=${e=>a.onUpdateField("geneticsType",e.target.value)}
          >
            <option value="photoperiod" ?selected=${r.geneticsType==="photoperiod"}>
              ${t.genetics_photoperiod||"Photoperiod"}
            </option>
            <option value="autoflower" ?selected=${r.geneticsType==="autoflower"}>
              ${t.genetics_autoflower||"Autoflower"}
            </option>
          </select>
        </div>
        <div class="jr-field">
          <label for="jr-meta-plants">${t.plant_count_label||"Plants"}</label>
          <input
            id="jr-meta-plants"
            class="jr-input"
            type="number"
            min="0"
            max="500"
            step="1"
            .value=${r.plantCount}
            @input=${e=>a.onUpdateField("plantCount",e.target.value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-substrate">${t.substrate_note_label||"Substrate / Pot"}</label>
          <input
            id="jr-meta-substrate"
            class="jr-input"
            type="text"
            maxlength="160"
            .value=${r.substrateNote}
            @input=${e=>a.onUpdateField("substrateNote",e.target.value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-yield">${t.dry_yield_label||"Dry yield (g)"}</label>
          <input
            id="jr-meta-yield"
            class="jr-input"
            type="number"
            min="0"
            max="10000"
            step="0.1"
            .value=${r.dryYieldGrams}
            @input=${e=>a.onUpdateField("dryYieldGrams",e.target.value)}
          />
        </div>
      </div>

      <div class="jr-composer-foot">
        <div class="jr-form-btns">
          <button
            type="button"
            class="jr-chip-btn"
            @click=${a.onClose}
          >
            ${t.cancel_btn||"Cancel"}
          </button>
          <button
            type="submit"
            class="jr-submit-btn"
            data-save-run-meta="true"
            ?disabled=${a.saving}
          >
            ${a.saving?t.saving||"Saving\u2026":t.save_changes_btn||"Save changes"}
          </button>
        </div>
      </div>
    </form>
  `}function Ji(a){if(!a.open)return m;let{payload:r,run:t}=a,e=a.labels,i=r.categories||[],n=t.status==="completed",s=n||!!a.noteTimestamp.trim(),l=!s&&!!r.can_capture_snapshot_now,o=!s&&!!r.has_camera,c=!s&&!!r.has_latest_snapshot,u=a.submitting||!a.noteText.trim()||!a.entityId;return p`
    <form class="jr-panel jr-composer" @submit=${a.onSubmit}>
      <div class="jr-panel-head">
        <span>${e.new_entry_btn||"New entry"}</span>
        <button
          type="button"
          class="jr-icon-btn"
          aria-label=${e.close||"Close"}
          @click=${a.onClose}
        >
          <ha-icon icon="mdi:close"></ha-icon>
        </button>
      </div>

      <div class="jr-cat-pills" role="group" aria-label=${e.category_label||"Category"}>
        ${i.map(d=>{let h=ae[d.id]||"#607d8b",g=a.category===d.id;return p`
            <button
              type="button"
              class="jr-cat-pill ${g?"is-selected":""}"
              style="--cat-color: ${h}"
              data-journal-cat=${d.id}
              aria-pressed=${g?"true":"false"}
              @click=${()=>a.onCategoryChange(d.id)}
            >
              <span class="jr-dot"></span>
              ${d.label}
            </button>
          `})}
      </div>

      <textarea
        class="jr-textarea"
        id="jr-note-input"
        aria-label=${e.note_placeholder||"Grow journal note"}
        maxlength="1000"
        placeholder=${e.note_placeholder||"Add a quick grow note (feeding, training, observation)\u2026"}
        .value=${a.noteText}
        @input=${d=>a.onNoteTextChange(d.target?.value||"")}
      ></textarea>

      <div class="jr-field">
        <label for="jr-composer-ts">
          ${e.date_time_label||"Date & time (optional, for backdating)"}
        </label>
        <input
          id="jr-composer-ts"
          class="jr-input"
          type="datetime-local"
          data-composer-timestamp="true"
          .value=${a.noteTimestamp}
          @input=${d=>a.onNoteTimestampChange(d.target?.value||"")}
        />
        <span class="jr-field-hint">
          ${n?e.backdate_archived_hint||"Select a date & time within this archived run":e.date_time_now_hint||"Leave empty for now"}
        </span>
      </div>

      <div class="jr-composer-foot">
        <div class="jr-photo-opts">
          ${l?p`
                <button
                  type="button"
                  class="jr-chip-btn ${a.photoMode==="capture"?"is-active":""}"
                  data-photo-mode="capture"
                  aria-pressed=${a.photoMode==="capture"?"true":"false"}
                  @click=${()=>a.onPhotoModeToggle("capture")}
                >
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                  ${e.attach_live_photo||"Attach live photo"}
                </button>
              `:o?p`
                  <span class="jr-guard-note" data-dark-guard="true">
                    <ha-icon icon="mdi:weather-night"></ha-icon>
                    ${r.dark_period_light_leak_guard?e.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":e.dark_guard_night||"Lights off \u2014 live photo disabled"}
                  </span>
                `:m}
          ${c?p`
                <button
                  type="button"
                  class="jr-chip-btn ${a.photoMode==="latest"?"is-active":""}"
                  data-photo-mode="latest"
                  aria-pressed=${a.photoMode==="latest"?"true":"false"}
                  @click=${()=>a.onPhotoModeToggle("latest")}
                >
                  <ha-icon icon="mdi:image-outline"></ha-icon>
                  ${e.link_latest_photo||"Link latest snapshot"}
                </button>
              `:m}
        </div>

        <div class="jr-form-btns">
          <button
            type="button"
            class="jr-chip-btn"
            @click=${a.onClose}
          >
            ${e.cancel_btn||"Cancel"}
          </button>
          <button type="submit" class="jr-submit-btn" ?disabled=${u}>
            ${a.submitting?e.saving||"Saving\u2026":e.add_btn||"Add entry"}
          </button>
        </div>
      </div>
    </form>
  `}function Zi(a){let r=a.lightbox;if(!r)return m;let t=a.labels,e=r.snapshotIndex!=null&&a.snapshots.length>1,i=!!r.filePath;return p`
    <div
      class="jr-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jr-lb-title"
      @click=${n=>{n.target===n.currentTarget&&a.onClose()}}
    >
      <div class="jr-lightbox-dialog">
        <div class="jr-lightbox-head">
          <div>
            <div class="jr-lightbox-title" id="jr-lb-title">${r.title}</div>
            ${r.subtitle?p`<div class="jr-lightbox-sub">${r.subtitle}</div>`:m}
          </div>
          <div class="jr-lightbox-head-actions">
            ${i?p`
                  <button
                    type="button"
                    class="jr-chip-btn is-danger"
                    data-lightbox-delete="true"
                    aria-label=${t.delete_snapshot_btn||"Delete photo"}
                    @click=${a.onToggleConfirmDelete}
                  >
                    <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    ${t.delete_snapshot_btn||"Delete photo"}
                  </button>
                `:m}
            <button
              type="button"
              class="jr-chip-btn"
              data-close-lightbox="true"
              @click=${a.onClose}
            >
              ✕ ${t.close||"Close"}
            </button>
          </div>
        </div>

        ${i&&a.confirmDelete?p`
              <div class="jr-lightbox-confirm">
                <div class="jr-confirm-bar" data-confirm-lightbox-delete="true">
                  <span>${t.confirm_delete_snapshot||"Delete this photo permanently?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${a.onCancelDelete}
                    >
                      ${t.cancel_btn||"Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-lightbox-yes="true"
                      ?disabled=${a.submitting}
                      @click=${()=>{r.filePath&&a.onConfirmDelete(r.filePath)}}
                    >
                      ${t.confirm_yes||"Delete"}
                    </button>
                  </span>
                </div>
              </div>
            `:m}

        <div class="jr-lightbox-stage">
          ${a.mediaUrls[r.path]?p`<img
                src=${a.mediaUrls[r.path]}
                alt=${r.title}
                @error=${()=>a.onImageError(r.path)}
              />`:p`<div class="jr-thumb-placeholder">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
              </div>`}
        </div>
        ${e?p`
              <div class="jr-lightbox-nav">
                <button
                  type="button"
                  class="jr-chip-btn"
                  @click=${()=>a.onStep(-1)}
                >
                  ← ${t.prev||"Previous"}
                </button>
                <span class="jr-lightbox-sub">
                  ${(r.snapshotIndex??0)+1} / ${a.snapshots.length}
                </span>
                <button
                  type="button"
                  class="jr-chip-btn"
                  @click=${()=>a.onStep(1)}
                >
                  ${t.next||"Next"} →
                </button>
              </div>
            `:m}
      </div>
    </div>
  `}var mn={seedling:"#84cc16",early_veg:"#22c55e",late_veg:"#10b981",stretch:"#0ea5e9",early_flower:"#f59e0b",late_flower:"#ec4899",drying:"#8b5cf6",curing:"#6366f1"};function fn(a){return a&&mn[a]||"#64748b"}function Yt(a){if(!a)return"";let r=Date.parse(a);if(!Number.isFinite(r)){let s=/^(\d{4}-\d{2}-\d{2})/.exec(a.trim());return s?s[1]:""}let t=new Date(r),e=t.getFullYear(),i=String(t.getMonth()+1).padStart(2,"0"),n=String(t.getDate()).padStart(2,"0");return`${e}-${i}-${n}`}function ve(a,r){let t=/^(\d{4})-(\d{2})-(\d{2})$/.exec(a);if(!t)return a;let e=new Date(Number(t[1]),Number(t[2])-1,Number(t[3]),12,0,0);try{return new Intl.DateTimeFormat(r||"en",{month:"short",day:"2-digit"}).format(e)}catch{return`${t[3]}.${t[2]}.`}}function Qi(a,r,t){let e=new Date(a,r,1,12,0,0);try{return new Intl.DateTimeFormat(t||"en",{month:"long",year:"numeric"}).format(e)}catch{return`${a}-${String(r+1).padStart(2,"0")}`}}function or(a){if(!a)return"";let r=Date.parse(a);if(!Number.isFinite(r))return"";let t=new Date(r),e=t.getFullYear(),i=String(t.getMonth()+1).padStart(2,"0"),n=String(t.getDate()).padStart(2,"0"),s=String(t.getHours()).padStart(2,"0"),l=String(t.getMinutes()).padStart(2,"0");return`${e}-${i}-${n}T${s}:${l}`}function lr(a){let r=String(a||"").trim();if(!r)return null;let t=Date.parse(r);return Number.isFinite(t)?new Date(t).toISOString():null}var wt=864e5;function sr(a){if(!a.length)return null;let r=a[0],t=a[0],e=0;for(let i of a)i<r&&(r=i),i>t&&(t=i),e+=i;return{min:r,avg:e/a.length,max:t}}function Xi(a,r,t,e,i=Date.now()){let n=r?[...r]:[],s=t?[...t]:[],l=e?[...e]:[],o=a.started_at?Date.parse(a.started_at):Number.NaN,c=a.finished_at?Date.parse(a.finished_at):Number.NaN,u=Number.isFinite(o)?o:Number.NaN,d=Number.isFinite(c)?c:a.status==="active"?i:Number.NaN,h=[];for(let _ of n){let C=Date.parse(_.started_at);if(Number.isFinite(C)&&h.push(C),_.ended_at){let v=Date.parse(_.ended_at);Number.isFinite(v)&&h.push(v)}}for(let _ of l){let C=Date.parse(_.timestamp_utc);Number.isFinite(C)&&h.push(C)}for(let _ of s){let C=Date.parse(_.captured_at);Number.isFinite(C)&&h.push(C)}if(Number.isFinite(u)||(u=h.length?Math.min(...h):i-wt),Number.isFinite(d)||(d=h.length?Math.max(...h,u+wt):i),h.length){let _=Math.max(...h);_>d&&(d=_);let C=Math.min(...h);C<u&&(u=C)}let g=Math.max(wt,d-u),b=Math.max(1,a.total_days||Math.ceil(g/wt)),f=n.length?[...n].sort((_,C)=>Date.parse(_.started_at)-Date.parse(C.started_at)):a.active_phase?[{phase:a.active_phase,phase_label:a.active_phase_label||a.active_phase,started_at:new Date(u).toISOString(),ended_at:a.finished_at,duration_days:b}]:[],y=f.map((_,C)=>{let v=Date.parse(_.started_at),E=f[C+1],z=_.ended_at?Date.parse(_.ended_at):E?Date.parse(E.started_at):d,N=Number.isFinite(v)&&Number.isFinite(z)?Math.max(wt*.5,z-v):Math.max(1,_.duration_days??1)*wt,k=typeof _.duration_days=="number"&&_.duration_days>0?_.duration_days:Math.max(1,Math.round(N/wt));return{ph:_,weight:N,durDays:k}}),L=y.reduce((_,C)=>_+C.weight,0)||1,M=y.length<=8?6:3,R=y.map(_=>Math.max(M,_.weight/L*100)),$=R.reduce((_,C)=>_+C,0)||100,S=[],D=0;for(let _=0;_<y.length;_+=1){let C=R[_]/$*100,v=y[_];S.push({phase:v.ph.phase,phaseLabel:v.ph.phase_label||v.ph.phase,color:fn(v.ph.phase),startedAt:v.ph.started_at,endedAt:v.ph.ended_at,durationDays:v.durDays,startPct:D,widthPct:C}),D+=C}let A=new Map,F=(_,C,v,E,z)=>{let N=A.get(_),k=typeof v=="number"&&v>0?v:Math.max(1,Math.floor((C-u)/wt)+1);return N?(C<N.firstTsMs&&(N.firstTsMs=C),E&&!N.phase&&(N.phase=E,N.phaseLabel=z)):(N={dateKey:_,runDay:k,phase:E,phaseLabel:z,firstTsMs:C,photoCount:0,noteCount:0,hasMilestone:!1,hasPhaseChange:!1,snapshots:[],temps:[],rhs:[],vpds:[],seenClimateKeys:new Set},A.set(_,N)),N},T=(_,C,v,E,z)=>{_.seenClimateKeys.has(C)||(_.seenClimateKeys.add(C),typeof v=="number"&&Number.isFinite(v)&&_.temps.push(v),typeof E=="number"&&Number.isFinite(E)&&_.rhs.push(E),typeof z=="number"&&Number.isFinite(z)&&_.vpds.push(z))};for(let _ of s){let C=Yt(_.captured_at);if(!C)continue;let v=Date.parse(_.captured_at),E=F(C,Number.isFinite(v)?v:u,_.run_day,_.phase,_.phase_label);E.photoCount+=1,E.snapshots.push(_),T(E,`snap:${_.file_path}`,_.canopy_temp_c,_.canopy_rh_pct,_.leaf_vpd_kpa)}for(let _ of l){let C=Yt(_.timestamp_utc);if(!C)continue;let v=Date.parse(_.timestamp_utc),E=F(C,Number.isFinite(v)?v:u,_.run_day,_.phase,_.phase_label);if(_.kind==="journal")E.noteCount+=1,_.category==="milestone"&&(E.hasMilestone=!0),T(E,`journal:${_.id}`,_.canopy_temp_c,_.canopy_rh_pct,_.leaf_vpd_kpa);else if(_.kind==="phase")E.hasPhaseChange=!0;else if(_.kind==="snapshot"){let z=_.file_path?`snap:${_.file_path}`:`tl:${_.id}`;T(E,z,_.canopy_temp_c,_.canopy_rh_pct,_.leaf_vpd_kpa)}}let G=[],Y=new Map,K=[...A.values()].sort((_,C)=>_.dateKey.localeCompare(C.dateKey));for(let _ of K){let C=(_.firstTsMs-u)/g*100,v=Math.max(2,Math.min(98,C)),E=sr(_.temps),z=sr(_.rhs),N=sr(_.vpds),k=Math.max(_.temps.length,_.rhs.length,_.vpds.length),j=k>0?{sampleCount:k,tempMin:E?E.min:null,tempAvg:E?E.avg:null,tempMax:E?E.max:null,rhMin:z?z.min:null,rhAvg:z?z.avg:null,rhMax:z?z.max:null,vpdMin:N?N.min:null,vpdAvg:N?N.avg:null,vpdMax:N?N.max:null}:null,U={dateKey:_.dateKey,runDay:_.runDay,phase:_.phase,phaseLabel:_.phaseLabel,positionPct:v,photoCount:_.photoCount,noteCount:_.noteCount,hasMilestone:_.hasMilestone,hasPhaseChange:_.hasPhaseChange,snapshots:_.snapshots,climateSummary:j};G.push(U),Y.set(_.dateKey,U)}return{startMs:u,endMs:d,startDateKey:Yt(new Date(u).toISOString()),endDateKey:Yt(new Date(d).toISOString()),totalDays:b,segments:S,days:G,daysByDate:Y}}function ta(a,r,t,e,i){let n=new Date(a,r,1),s=new Date(a,r+1,0).getDate(),l=(n.getDay()+6)%7,o=[];for(let d=0;d<l;d+=1)o.push({dateKey:null,dayNum:null,inRunRange:!1,bucket:null});let c=String(r+1).padStart(2,"0");for(let d=1;d<=s;d+=1){let h=String(d).padStart(2,"0"),g=`${a}-${c}-${h}`,b=(!e||g>=e)&&(!i||g<=i);o.push({dateKey:g,dayNum:d,inRunRange:b,bucket:t.get(g)??null})}let u=(7-o.length%7)%7;for(let d=0;d<u;d+=1)o.push({dateKey:null,dayNum:null,inRunRange:!1,bucket:null});return o}function ea(a){let{model:r,lang:t,labels:e}=a;if(!r.segments.length&&!r.days.length)return m;let i=e.day_prefix||"Day",n=e.days_unit||"d",s=(e.weekdays_short||"Mo,Tu,We,Th,Fr,Sa,Su").split(",").map(o=>o.trim()).filter(Boolean),l=a.calendarOpen?ta(a.calendarYear,a.calendarMonth0,r.daysByDate,r.startDateKey,r.endDateKey):[];return p`
    <div class="jr-macro-wrap" data-macro-timeline="true">
      <div class="jr-macro-head">
        <span class="jr-macro-head-left">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          ${e.timeline_bar_heading||"Grow Timeline"} · ${i} 1–${r.totalDays}
        </span>
        <button
          type="button"
          class="jr-chip-btn ${a.calendarOpen?"is-active":""}"
          data-toggle-calendar="true"
          aria-expanded=${a.calendarOpen?"true":"false"}
          @click=${a.onToggleCalendar}
        >
          <ha-icon icon="mdi:calendar-month-outline"></ha-icon>
          ${e.calendar_toggle||"Calendar"}
        </button>
      </div>

      <div class="jr-macro-bar-wrap">
        <div class="jr-macro-bar" role="group" aria-label=${e.timeline_bar_heading||"Grow Timeline"}>
          ${r.segments.map(o=>{let c=a.selectedPhaseFilter===o.phase,u=a.selectedPhaseFilter!==null&&!c;return p`
              <button
                type="button"
                class="jr-macro-seg ${c?"is-selected":""} ${u?"is-dimmed":""}"
                style="width:${o.widthPct.toFixed(2)}%;background:${o.color}"
                data-macro-phase=${o.phase}
                aria-pressed=${c?"true":"false"}
                title=${`${o.phaseLabel} (${o.durationDays} ${n})`}
                @click=${()=>a.onTogglePhase(o.phase)}
              >
                ${o.widthPct>=14?o.phaseLabel:""}
              </button>
            `})}
        </div>

        ${r.days.length?p`
              <div class="jr-macro-markers">
                ${r.days.map(o=>{let c=o.hasMilestone?"is-milestone":o.photoCount>0&&o.noteCount===0?"is-photo":"",u=a.selectedDateKey===o.dateKey,d=`${i} ${o.runDay} (${ve(o.dateKey,t)}) \xB7 ${o.photoCount} \u{1F4F7} \xB7 ${o.noteCount} \u{1F4DD}`;return p`
                    <button
                      type="button"
                      class="jr-marker-btn ${c} ${u?"is-selected":""}"
                      style="left:${o.positionPct.toFixed(2)}%"
                      data-macro-day=${o.dateKey}
                      aria-label=${d}
                      title=${d}
                      @click=${()=>a.onToggleDay(o.dateKey)}
                    ></button>
                  `})}
              </div>
            `:m}
      </div>

      ${r.segments.length?p`
            <div class="jr-macro-legend">
              ${r.segments.map(o=>{let c=a.selectedPhaseFilter===o.phase;return p`
                  <button
                    type="button"
                    class="jr-phase-pill ${c?"is-selected":""}"
                    data-legend-phase=${o.phase}
                    aria-pressed=${c?"true":"false"}
                    @click=${()=>a.onTogglePhase(o.phase)}
                  >
                    <span class="jr-dot" style="--cat-color:${o.color}"></span>
                    ${o.phaseLabel} · ${o.durationDays} ${n}
                  </button>
                `})}
            </div>
          `:m}

      ${r.days.length?p`
            <div class="jr-day-strip" role="group" aria-label=${e.day_summary_heading||"Daily summary"}>
              ${r.days.map(o=>{let c=a.selectedDateKey===o.dateKey;return p`
                  <button
                    type="button"
                    class="jr-day-chip ${c?"is-selected":""}"
                    data-day-chip=${o.dateKey}
                    aria-pressed=${c?"true":"false"}
                    @click=${()=>a.onToggleDay(o.dateKey)}
                  >
                    <span>${i} ${o.runDay} · ${ve(o.dateKey,t)}</span>
                    <span class="jr-day-dots">
                      ${o.photoCount>0?p`<span class="jr-mini-dot is-photo"></span>`:m}
                      ${o.noteCount>0?p`<span class="jr-mini-dot is-note"></span>`:m}
                      ${o.hasMilestone?p`<span class="jr-mini-dot is-milestone"></span>`:m}
                    </span>
                  </button>
                `})}
            </div>
          `:m}

      ${a.calendarOpen?p`
            <div class="jr-cal-wrap" data-calendar-grid="true">
              <div class="jr-cal-nav">
                <button
                  type="button"
                  class="jr-icon-btn"
                  data-cal-prev="true"
                  aria-label=${e.prev_month||"Previous month"}
                  @click=${()=>a.onShiftCalendarMonth(-1)}
                >
                  <ha-icon icon="mdi:chevron-left"></ha-icon>
                </button>
                <span>
                  ${Qi(a.calendarYear,a.calendarMonth0,t)}
                </span>
                <button
                  type="button"
                  class="jr-icon-btn"
                  data-cal-next="true"
                  aria-label=${e.next_month||"Next month"}
                  @click=${()=>a.onShiftCalendarMonth(1)}
                >
                  <ha-icon icon="mdi:chevron-right"></ha-icon>
                </button>
              </div>
              <div class="jr-cal-grid">
                ${s.map(o=>p`<div class="jr-cal-wd">${o}</div>`)}
                ${l.map(o=>{if(!o.dateKey||o.dayNum===null)return p`<div class="jr-cal-cell" aria-hidden="true"></div>`;let c=o.bucket,u=a.selectedDateKey===o.dateKey,d=["jr-cal-cell",o.inRunRange?"is-in-run":"",c?"has-activity":"",u?"is-selected":""].filter(Boolean).join(" ");return p`
                    <button
                      type="button"
                      class=${d}
                      ?disabled=${!c}
                      data-cal-day=${o.dateKey}
                      aria-pressed=${u?"true":"false"}
                      @click=${()=>{c&&a.onToggleDay(o.dateKey)}}
                    >
                      <span>${o.dayNum}</span>
                      ${c?p`
                            <span class="jr-day-dots">
                              ${c.photoCount>0?p`<span class="jr-mini-dot is-photo"></span>`:m}
                              ${c.noteCount>0?p`<span class="jr-mini-dot is-note"></span>`:m}
                              ${c.hasMilestone?p`<span class="jr-mini-dot is-milestone"></span>`:m}
                            </span>
                          `:m}
                    </button>
                  `})}
              </div>
            </div>
          `:m}
    </div>
  `}function ra(a){let{bucket:r,lang:t,labels:e}=a;if(!r)return m;let i=e.day_prefix||"Day",n=r.climateSummary,s=n?_e(n.tempMin,n.tempAvg,n.tempMax,1," \xB0C"):null,l=n?_e(n.rhMin,n.rhAvg,n.rhMax,0,"% RH"):null,o=n?_e(n.vpdMin,n.vpdAvg,n.vpdMax,2," kPa"):null;return p`
    <div class="jr-day-summary" data-day-summary="true">
      <div class="jr-day-summary-head">
        <div class="jr-day-summary-title">
          <ha-icon icon="mdi:calendar-today"></ha-icon>
          <span>
            ${i} ${r.runDay} · ${ve(r.dateKey,t)}
            ${r.phaseLabel?` \xB7 ${r.phaseLabel}`:""}
          </span>
        </div>
        <button
          type="button"
          class="jr-chip-btn is-active"
          data-clear-day-filter="true"
          @click=${a.onClearDayFilter}
        >
          ${e.all_days_label||"All days"} ✕
        </button>
      </div>

      <div class="jr-day-climate-grid">
        <span>
          <strong>
            ${(e.day_photos_count||"{count} photo(s)").replace("{count}",String(r.photoCount))}
          </strong>
          ·
          <strong>
            ${(e.day_notes_count||"{count} note(s)").replace("{count}",String(r.noteCount))}
          </strong>
        </span>
        ${s||l||o?p`
              <span>
                ${e.day_climate_label||"Day climate"}:
                ${[s,l,o].filter(Boolean).join(" \xB7 ")}
              </span>
            `:p`<span>${e.day_no_climate||"No climate samples recorded on this day."}</span>`}
      </div>

      ${r.snapshots.length?p`
            <div class="jr-strip">
              ${r.snapshots.map(c=>{let u=a.allSnapshots.findIndex(h=>h.file_path===c.file_path),d=c.image_url?a.mediaUrls[c.image_url]:null;return p`
                  <button
                    type="button"
                    class="jr-thumb-card"
                    data-media-path=${c.image_url||m}
                    @click=${()=>{u>=0&&a.onOpenSnapshot(u)}}
                  >
                    ${d?p`<img
                          class="jr-thumb-img"
                          src=${d}
                          alt=${`${i} ${c.run_day}`}
                          @error=${()=>a.onImageError(c.image_url)}
                        />`:p`<div class="jr-thumb-placeholder">
                          <ha-icon icon="mdi:camera-outline"></ha-icon>
                        </div>`}
                    <div class="jr-thumb-meta">
                      ${Gt(c.captured_at,t)}
                    </div>
                  </button>
                `})}
            </div>
          `:m}
    </div>
  `}function ia(a){let{payload:r,run:t,snapshots:e,labels:i}=a,n=t.status==="active"&&!!r.has_camera;if(!e.length&&!t.timelapse_url&&!n)return m;let s=i.day_prefix||"Day",l=!!r.can_capture_snapshot_now,o=r.dark_period_light_leak_guard?i.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":i.dark_guard_night||"Lights off \u2014 live camera photo disabled";return p`
    <div class="jr-gallery-wrap">
      <div class="jr-subhead">
        <span class="jr-subhead-title">
          <ha-icon icon="mdi:camera-burst"></ha-icon>
          ${i.photos_heading||"Photo Timeline"} (${e.length})
        </span>
        <div class="jr-subhead-actions">
          ${n?p`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-capture-snapshot="true"
                  ?disabled=${!l||a.capturingSnapshot}
                  @click=${a.onCaptureSnapshotNow}
                >
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                  ${a.capturingSnapshot?i.snapshot_capturing||"Capturing\u2026":i.snapshot_now_btn||"Snapshot now"}
                </button>
                ${l?m:p`
                      <kc-tooltip
                        label=${i.snapshot_now_btn||"Snapshot now"}
                        text=${o}
                      ></kc-tooltip>
                    `}
              `:m}
          ${t.timelapse_url?p`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-open-timelapse="true"
                  @click=${()=>a.onOpenTimelapse(t)}
                >
                  <ha-icon icon="mdi:play-circle-outline"></ha-icon>
                  ${i.play_timelapse||"Play Timelapse GIF"}
                </button>
              `:m}
        </div>
      </div>
      ${e.length?p`
            <div class="jr-strip">
              ${e.map((c,u)=>{let d=c.image_url?a.mediaUrls[c.image_url]:null,h=Wt(c);return p`
                  <button
                    type="button"
                    class="jr-thumb-card"
                    data-snap-idx=${String(u)}
                    data-media-path=${c.image_url||m}
                    @click=${()=>a.onOpenSnapshot(u)}
                  >
                    ${d?p`<img
                          class="jr-thumb-img"
                          src=${d}
                          alt=${`${s} ${c.run_day} ${c.phase_label}`}
                          @error=${()=>a.onImageError(c.image_url)}
                        />`:p`<div class="jr-thumb-placeholder">
                          <ha-icon icon="mdi:camera-outline"></ha-icon>
                        </div>`}
                    <div class="jr-thumb-meta">
                      <strong>${s} ${c.run_day}</strong> · ${c.phase_label}
                    </div>
                    ${h?p`<div class="jr-thumb-meta">${h}</div>`:m}
                  </button>
                `})}
            </div>
          `:m}
    </div>
  `}var aa=q`
  ha-card {
    container-type: inline-size;
    padding: 14px 16px;
    color: var(--primary-text-color);
    background: var(--kc-surface-card);
  }
  ha-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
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
  .jr-run-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    flex: 1 1 280px;
    min-width: 0;
  }
  .jr-select {
    flex: 1 1 200px;
    min-width: 0;
    font-weight: 600;
  }
  .jr-actions-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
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
    min-height: 34px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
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
  .jr-chip-btn.is-primary {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .jr-chip-btn.is-primary:hover:not(:disabled) {
    color: var(--text-primary-color, #fff);
    filter: brightness(1.06);
  }
  .jr-chip-btn.is-danger {
    color: var(--error-color, #d9534f);
    border-color: color-mix(in srgb, var(--error-color, #d9534f) 45%, transparent);
    background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
  }
  .jr-chip-btn.is-danger:hover:not(:disabled) {
    background: var(--error-color, #d9534f);
    color: #fff;
  }
  .jr-chip-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .jr-icon-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--secondary-text-color);
    border-radius: 50%;
    width: 32px;
    height: 32px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .jr-icon-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }
  .jr-icon-btn.is-danger:hover:not(:disabled) {
    color: var(--error-color, #d9534f);
    background: color-mix(in srgb, var(--error-color, #d9534f) 12%, transparent);
  }
  .jr-icon-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .jr-kpis {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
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
    font-variant-numeric: tabular-nums;
  }
  .jr-kpi ha-icon {
    --mdc-icon-size: 14px;
  }
  .jr-kpi.is-active-run {
    color: var(--success-color, #2e7d32);
    border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
    background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
  }
  .jr-kpi.is-genetics {
    color: var(--primary-text-color);
    border-color: color-mix(in srgb, #10b981 38%, transparent);
    background: color-mix(in srgb, #10b981 11%, transparent);
  }
  .jr-kpi.is-genetics.is-auto {
    border-color: color-mix(in srgb, #8b5cf6 42%, transparent);
    background: color-mix(in srgb, #8b5cf6 12%, transparent);
  }
  .jr-kpi.is-efficiency {
    color: var(--success-color, #2e7d32);
    border-color: color-mix(in srgb, #22c55e 45%, transparent);
    background: color-mix(in srgb, #22c55e 12%, transparent);
  }
  .jr-meta-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    margin-bottom: 10px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
  }
  .jr-meta-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .jr-meta-item strong {
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .jr-panel {
    padding: 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    margin-bottom: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .jr-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
  }
  .jr-form-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px 12px;
  }
  .jr-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .jr-field label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .jr-input {
    width: 100%;
    box-sizing: border-box;
    min-height: 38px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
  }
  .jr-field-hint {
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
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
    min-height: 30px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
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
    min-height: 62px;
    max-height: 180px;
    resize: vertical;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-border-strong);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-s);
    line-height: 1.45;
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
  .jr-form-btns {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }
  .jr-guard-note {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    padding: 4px 9px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent);
  }
  .jr-submit-btn {
    border: none;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
    border-radius: var(--kc-radius-pill);
    padding: 7px 15px;
    min-height: 36px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .jr-submit-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .jr-feedback {
    font-size: var(--kc-font-xs);
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-subtle);
    color: var(--secondary-text-color);
    margin-bottom: 10px;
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

  /* Two-level interactive Grow Timeline (W-27 / W-30) */
  .jr-macro-wrap {
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
  }
  .jr-macro-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .jr-macro-head-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-macro-bar-wrap {
    position: relative;
    padding-bottom: 16px;
  }
  .jr-macro-bar {
    display: flex;
    width: 100%;
    height: 28px;
    border-radius: 8px;
    overflow: hidden;
    background: var(--kc-divider);
    gap: 2px;
  }
  .jr-macro-seg {
    border: none;
    padding: 0 6px;
    height: 100%;
    color: #fff;
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 700;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
    transition: filter 0.14s ease, opacity 0.14s ease;
  }
  .jr-macro-seg:hover {
    filter: brightness(1.08);
  }
  .jr-macro-seg.is-dimmed {
    opacity: 0.38;
  }
  .jr-macro-seg.is-selected {
    box-shadow: inset 0 0 0 2px #fff;
  }
  .jr-macro-markers {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 14px;
  }
  .jr-marker-btn {
    position: absolute;
    top: 1px;
    transform: translateX(-50%);
    width: 12px;
    height: 12px;
    padding: 0;
    border-radius: 50%;
    border: 2px solid var(--kc-surface-card);
    background: var(--primary-color, #03a9f4);
    cursor: pointer;
    transition: transform 0.12s ease;
  }
  .jr-marker-btn:hover,
  .jr-marker-btn.is-selected {
    transform: translateX(-50%) scale(1.3);
    z-index: 2;
  }
  .jr-marker-btn.is-photo {
    background: #14b8a6;
  }
  .jr-marker-btn.is-milestone {
    background: #f59e0b;
    width: 14px;
    height: 14px;
    top: 0;
  }
  .jr-macro-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .jr-phase-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--secondary-text-color);
    border-radius: var(--kc-radius-pill);
    padding: 2px 8px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
  }
  .jr-phase-pill.is-selected {
    color: var(--primary-text-color);
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-day-strip {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding: 8px 0 2px;
    scrollbar-width: thin;
  }
  .jr-day-chip {
    flex: 0 0 auto;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    border-radius: var(--kc-radius-s);
    padding: 4px 9px;
    font-family: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }
  .jr-day-chip:hover {
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-day-chip.is-selected {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-color, #03a9f4);
  }
  .jr-day-dots {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .jr-mini-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
  }
  .jr-mini-dot.is-photo {
    background: #14b8a6;
  }
  .jr-mini-dot.is-note {
    background: #03a9f4;
  }
  .jr-mini-dot.is-milestone {
    background: #f59e0b;
  }

  /* Collapsible Monthly Calendar (W-30) */
  .jr-cal-wrap {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }
  .jr-cal-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
    font-size: var(--kc-font-s);
    font-weight: 600;
  }
  .jr-cal-grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 4px;
  }
  .jr-cal-wd {
    text-align: center;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    padding: 2px 0;
  }
  .jr-cal-cell {
    min-height: 36px;
    border-radius: var(--kc-radius-s);
    border: 1px solid transparent;
    background: transparent;
    color: var(--secondary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 3px 2px;
    cursor: default;
    font-variant-numeric: tabular-nums;
  }
  .jr-cal-cell.is-in-run {
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    border-color: var(--kc-divider);
  }
  .jr-cal-cell.has-activity {
    cursor: pointer;
    font-weight: 700;
  }
  .jr-cal-cell.has-activity:hover {
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-cal-cell.is-selected {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    color: var(--primary-color, #03a9f4);
  }

  /* Daily Summary Card (W-30) */
  .jr-day-summary {
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 40%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .jr-day-summary-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }
  .jr-day-summary-title {
    font-size: var(--kc-font-s);
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-day-climate-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    font-variant-numeric: tabular-nums;
  }
  .jr-day-climate-grid strong {
    color: var(--primary-text-color);
  }

  /* Gallery & Snapshot strip */
  .jr-gallery-wrap {
    margin-bottom: 12px;
  }
  .jr-subhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .jr-subhead-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-subhead-actions {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .jr-strip {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 4px;
    scrollbar-width: thin;
  }
  .jr-thumb-card {
    flex: 0 0 118px;
    border-radius: 9px;
    overflow: hidden;
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-subtle);
    cursor: pointer;
    padding: 0;
    text-align: left;
    color: var(--primary-text-color);
  }
  .jr-thumb-card:hover {
    border-color: var(--primary-color, #03a9f4);
  }
  .jr-thumb-img {
    width: 100%;
    height: 80px;
    object-fit: cover;
    display: block;
    background: rgba(127, 127, 127, 0.15);
  }
  .jr-thumb-placeholder {
    width: 100%;
    height: 80px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--kc-font-xs);
    color: var(--secondary-text-color);
    background: rgba(127, 127, 127, 0.12);
  }
  .jr-thumb-meta {
    padding: 4px 6px;
    font-size: 0.74rem;
    line-height: 1.25;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .jr-run-notes {
    padding: 8px 10px;
    border-radius: var(--kc-radius-s);
    border-left: 3px solid var(--primary-color, #03a9f4);
    background: var(--kc-surface-subtle);
    font-size: var(--kc-font-s);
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
    align-items: center;
    gap: 5px;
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
  .jr-item-right {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .jr-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: var(--kc-radius-pill);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    background: var(--kc-surface-subtle);
    border: 1px solid var(--kc-divider);
    color: var(--primary-text-color);
  }
  .jr-badge ha-icon {
    --mdc-icon-size: 14px;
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
    font-variant-numeric: tabular-nums;
  }
  .jr-confirm-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--error-color, #d9534f) 38%, transparent);
    font-size: var(--kc-font-xs);
    color: var(--primary-text-color);
  }
  .jr-confirm-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-inline-photo {
    flex: 0 0 76px;
    width: 76px;
    height: 56px;
    border-radius: 7px;
    overflow: hidden;
    border: 1px solid var(--kc-border-strong);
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
    padding: 16px 10px;
    text-align: center;
    font-size: var(--kc-font-s);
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
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
  }
  .jr-lightbox-head-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .jr-lightbox-title {
    font-size: 0.92rem;
    font-weight: 600;
  }
  .jr-lightbox-sub {
    font-size: 0.78rem;
    color: var(--secondary-text-color);
  }
  .jr-lightbox-stage {
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
    max-height: 70vh;
    overflow: hidden;
  }
  .jr-lightbox-stage img {
    max-width: 100%;
    max-height: 70vh;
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
  .jr-lightbox-confirm {
    padding: 8px 14px;
    border-top: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
  }
  @container (min-width: 680px) {
    .jr-form-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .jr-thumb-card {
      flex: 0 0 140px;
    }
    .jr-thumb-img,
    .jr-thumb-placeholder {
      height: 92px;
    }
    .jr-inline-photo {
      flex: 0 0 92px;
      width: 92px;
      height: 66px;
    }
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  textarea:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
`;var cr=class extends V{constructor(){super();this._hass=null;this._loading=!1;this._fetchSeq=0;this._lastSignature="";this._retryAfterMs=0;this._mediaLoader=new be({getHass:()=>this._hass,isConnected:()=>this.isConnected,getShadowRoot:()=>this.shadowRoot,getProtectedPath:()=>this._lightbox?.path??null,getMediaUrls:()=>this._mediaUrls,setMediaUrls:t=>{this._mediaUrls=t}});this._lightboxTrigger=null;this._onKeyDownBound=t=>{t.key==="Escape"&&this._lightbox?(t.preventDefault(),this._closeLightbox()):t.key==="ArrowLeft"&&this._lightbox?.snapshotIndex!=null?(t.preventDefault(),this._stepLightbox(-1)):t.key==="ArrowRight"&&this._lightbox?.snapshotIndex!=null&&(t.preventDefault(),this._stepLightbox(1))};let t=new Date;this._config={},this._payload=null,this._selectedRunId=null,this._composerOpen=!1,this._category="note",this._noteText="",this._noteTimestamp="",this._photoMode="none",this._filter="all",this._newestFirst=!0,this._selectedDateKey=null,this._selectedPhaseFilter=null,this._calendarOpen=!1,this._calendarYear=t.getFullYear(),this._calendarMonth0=t.getMonth(),this._exportScope="run",this._editRunOpen=!1,this._runDraft=null,this._savingRun=!1,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null,this._confirmLightboxDelete=!1,this._capturingSnapshot=!1,this._submitting=!1,this._downloading=!1,this._feedbackText="",this._feedbackKind="",this._error=null,this._mediaUrls={},this._lightbox=null}static{this.styles=[it,It,xt,ut,aa]}static{this.properties={_config:{state:!0},_payload:{state:!0},_selectedRunId:{state:!0},_composerOpen:{state:!0},_category:{state:!0},_noteText:{state:!0},_noteTimestamp:{state:!0},_photoMode:{state:!0},_filter:{state:!0},_newestFirst:{state:!0},_selectedDateKey:{state:!0},_selectedPhaseFilter:{state:!0},_calendarOpen:{state:!0},_calendarYear:{state:!0},_calendarMonth0:{state:!0},_exportScope:{state:!0},_editRunOpen:{state:!0},_runDraft:{state:!0},_savingRun:{state:!0},_editingEntry:{state:!0},_confirmDeleteEntryId:{state:!0},_confirmDeleteSnapshotPath:{state:!0},_confirmLightboxDelete:{state:!0},_capturingSnapshot:{state:!0},_submitting:{state:!0},_downloading:{state:!0},_feedbackText:{state:!0},_feedbackKind:{state:!0},_error:{state:!0},_mediaUrls:{state:!0},_lightbox:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-journal-card"}}connectedCallback(){super.connectedCallback(),typeof window<"u"&&window.addEventListener("keydown",this._onKeyDownBound),this._payload?.found&&this.updateComplete.then(()=>{this.isConnected&&this._observeOrHydrateMedia()})}updated(){this.isConnected&&this._payload?.found&&this._observeOrHydrateMedia()}disconnectedCallback(){super.disconnectedCallback(),typeof window<"u"&&window.removeEventListener("keydown",this._onKeyDownBound),this._teardownMediaLoader()}_teardownMediaLoader(){this._mediaLoader.teardown()}setConfig(t){this._config=t||{},this._lastSignature="",this._retryAfterMs=0,this._hass&&this._loadJournal(void 0,!0)}set hass(t){if(this._hass=t,!t)return;let e=this._stateSignature(t);(e!==this._lastSignature||!this._payload&&!this._loading&&Date.now()>=this._retryAfterMs)&&(this._lastSignature=e,this._loadJournal())}get hass(){return this._hass}getCardSize(){return 6}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return st(this._hass,this._config.language)}_stateSignature(t){let e=this._resolvedLang(),i=this._payload?.status_entity_id||this._config.entity||"",n=this._payload?.phase_entity_id||"",s=i&&t.states?.[i]?.state||"",l=n&&t.states?.[n]?.state||"";return`${e}|${this._selectedRunId||""}|${s}|${l}`}_syncCalendarAnchor(t){let e=t.finished_at||t.started_at,i=e?Date.parse(e):Date.now(),n=Number.isFinite(i)?new Date(i):new Date;this._calendarYear=n.getFullYear(),this._calendarMonth0=n.getMonth()}async _loadJournal(t,e=!1){if(!this._hass||typeof this._hass.callWS!="function"||!e&&this._loading&&t===void 0)return;let i=++this._fetchSeq;this._loading=!0;try{let n={type:"kraut_control/journal",language:this._resolvedLang()};this._config.growbox&&(n.growbox=this._config.growbox),this._config.entity&&(n.entity_id=this._config.entity);let s=t!==void 0?t:this._selectedRunId;s&&(n.run_id=s);let l=await this._hass.callWS(n);if(i!==this._fetchSeq)return;let o=this._payload?.selected_run?.run_id||null,c=l.selected_run?.run_id||null;o&&c&&o!==c&&(this._teardownMediaLoader(),this._selectedDateKey=null,this._selectedPhaseFilter=null,this._editRunOpen=!1,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null),this._payload=l,this._error=null,this._retryAfterMs=0,l.found&&l.selected_run&&(this._selectedRunId=l.selected_run.run_id,(!o||o!==c)&&this._syncCalendarAnchor(l.selected_run),!l.can_capture_snapshot_now&&this._photoMode==="capture"&&(this._photoMode="none"),!l.has_latest_snapshot&&this._photoMode==="latest"&&(this._photoMode="none"),typeof IntersectionObserver!="function"&&this._hydrateMediaUrls(l)),this._hass&&(this._lastSignature=this._stateSignature(this._hass))}catch(n){if(i!==this._fetchSeq)return;this._error=B(n),this._retryAfterMs=Date.now()+15e3}finally{i===this._fetchSeq&&(this._loading=!1)}}_observeOrHydrateMedia(){this._mediaLoader.observeOrHydrate(this._payload)}_hydrateMediaUrls(t){this._mediaLoader.hydratePayload(t)}_enqueueMediaFetch(t,e){this._mediaLoader.enqueue(t,e)}_onImageError(t){this._mediaLoader.onImageError(t)}_onRunSwitch(t){let i=t.target?.value||null;this._selectedRunId=i,this._feedbackText="",this._feedbackKind="",this._composerOpen=!1,this._editRunOpen=!1,this._selectedDateKey=null,this._selectedPhaseFilter=null,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null,this._teardownMediaLoader(),this._loadJournal(i,!0)}_toggleComposer(t){this._composerOpen=!this._composerOpen,this._composerOpen&&(this._editRunOpen=!1,this._noteTimestamp=t.status==="completed"?or(t.finished_at||t.started_at):"",t.status==="completed"&&(this._photoMode="none"))}_toggleEditRun(t){this._editRunOpen=!this._editRunOpen,this._editRunOpen&&(this._composerOpen=!1,this._runDraft={runName:t.run_name||"",cultivar:t.cultivar||"",breeder:t.breeder||"",geneticsType:t.genetics_type||"photoperiod",plantCount:t.plant_count!=null?String(t.plant_count):"",substrateNote:t.substrate_note||"",dryYieldGrams:t.dry_yield_grams!=null?String(t.dry_yield_grams):""})}async _onSaveRunMetadata(t){t.preventDefault();let e=this._payload,i=e?.selected_run,n=this._runDraft,s=e?.status_entity_id||this._config.entity,l=e?.labels||{};if(!(!this._hass||!s||!i||!n||this._savingRun)){this._savingRun=!0,this._feedbackText="",this._feedbackKind="";try{let o=n.plantCount.trim(),c=n.dryYieldGrams.trim(),u={run_id:i.run_id,run_name:n.runName.trim(),cultivar:n.cultivar.trim(),breeder:n.breeder.trim(),genetics_type:n.geneticsType||"photoperiod",substrate_note:n.substrateNote.trim(),plant_count:o===""?0:Math.max(0,Math.round(Number(o))),dry_yield_grams:c===""?0:Math.max(0,Number(c))};await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"update_run_metadata",target:{entity_id:s},service_data:u,return_response:!0}),this._editRunOpen=!1,et(l.run_updated||"Run metadata saved.",{host:this,kind:"success"}),await this._loadJournal(i.run_id,!0)}catch(o){let c=B(o);this._feedbackText=`${l.save_error||"Could not save:"} ${c}`,this._feedbackKind="is-error"}finally{this._savingRun=!1}}}async _onSubmitEntry(t){t.preventDefault();let e=this._payload,i=e?.selected_run,n=e?.status_entity_id||this._config.entity,s=this._noteText.trim(),l=e?.labels||{};if(!(!this._hass||!n||!i||!s||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let o=lr(this._noteTimestamp),c=i.status==="completed"||!!o,u={text:s,category:this._category,attach_snapshot:!c&&this._photoMode==="capture",use_latest_snapshot:!c&&this._photoMode==="latest"};o&&(u.timestamp=o),i.status==="completed"&&(u.run_id=i.run_id);let d=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"add_journal_entry",target:{entity_id:n},service_data:u,return_response:!0}),g=(d?.response??d??{}).entry??{},b=String(g.snapshot_status||"");if(this._noteText="",this._noteTimestamp="",this._photoMode="none",this._composerOpen=!1,b==="dark_period_flowering_guard"){let f=l.saved_photo_blocked_flower||"Entry saved \u2014 live photo blocked during flowering dark period.";this._feedbackText=f,this._feedbackKind="is-warn",et(f,{host:this,kind:"warning",durationMs:5500})}else if(b==="dark_period_guard"){let f=l.saved_photo_blocked_dark||"Entry saved \u2014 live photo skipped during lights-off.";this._feedbackText=f,this._feedbackKind="is-warn",et(f,{host:this,kind:"warning",durationMs:5500})}else b==="captured"?et(l.saved_with_photo||"Entry & photo saved.",{host:this,kind:"success"}):b==="skipped_backdated"||o?et(l.saved_backdated||"Backdated journal entry saved.",{host:this,kind:"success"}):et(l.saved_ok||"Entry saved.",{host:this,kind:"success"});await this._loadJournal(i.run_id,!0)}catch(o){let c=B(o);this._feedbackText=`${l.save_error||"Could not save entry:"} ${c}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}_startEditEntry(t){t.entry_id&&(this._confirmDeleteEntryId=null,this._editingEntry={entryId:t.entry_id,category:t.category||"note",text:t.text||"",timestampLocal:or(t.timestamp_utc)})}async _onSaveEntryEdit(t){t.preventDefault();let e=this._payload,i=e?.selected_run,n=this._editingEntry,s=e?.status_entity_id||this._config.entity,l=e?.labels||{};if(!this._hass||!s||!i||!n||this._submitting)return;let o=n.text.trim();if(o){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let c={entry_id:n.entryId,run_id:i.run_id,text:o,category:n.category},u=lr(n.timestampLocal);u&&(c.timestamp=u),await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"update_journal_entry",target:{entity_id:s},service_data:c,return_response:!0}),this._editingEntry=null,et(l.entry_updated||"Journal entry updated.",{host:this,kind:"success"}),await this._loadJournal(i.run_id,!0)}catch(c){let u=B(c);this._feedbackText=`${l.save_error||"Could not save entry:"} ${u}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDeleteEntry(t){let e=this._payload,i=e?.selected_run,n=e?.status_entity_id||this._config.entity,s=e?.labels||{};if(!(!this._hass||!n||!i||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"delete_journal_entry",target:{entity_id:n},service_data:{entry_id:t,run_id:i.run_id},return_response:!0}),this._confirmDeleteEntryId=null,this._editingEntry?.entryId===t&&(this._editingEntry=null),et(s.entry_deleted||"Journal entry deleted.",{host:this,kind:"success"}),await this._loadJournal(i.run_id,!0)}catch(l){let o=B(l);this._feedbackText=`${s.delete_error||"Delete failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onCaptureSnapshotNow(){let t=this._payload,e=t?.selected_run,i=t?.status_entity_id||this._config.entity,n=t?.labels||{};if(!(!this._hass||!i||!e||!t?.can_capture_snapshot_now||this._capturingSnapshot)){this._capturingSnapshot=!0,this._feedbackText="",this._feedbackKind="";try{await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"capture_snapshot",target:{entity_id:i},service_data:{allow_dark:!1},return_response:!0}),et(n.snapshot_captured||"Snapshot captured.",{host:this,kind:"success"}),await this._loadJournal(e.run_id,!0)}catch(s){let l=B(s);this._feedbackText=`${n.snapshot_capture_error||"Snapshot failed:"} ${l}`,this._feedbackKind="is-error"}finally{this._capturingSnapshot=!1}}}async _onDeleteSnapshot(t){let e=this._payload,i=e?.selected_run,n=e?.status_entity_id||this._config.entity,s=e?.labels||{};if(!(!this._hass||!n||!i||!t||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"delete_snapshot",target:{entity_id:n},service_data:{file_path:t,run_id:i.run_id},return_response:!0}),this._confirmDeleteSnapshotPath=null,this._confirmLightboxDelete=!1,this._lightbox?.filePath===t&&this._closeLightbox(),et(s.snapshot_deleted||"Photo deleted.",{host:this,kind:"success"}),await this._loadJournal(i.run_id,!0)}catch(l){let o=B(l);this._feedbackText=`${s.delete_error||"Delete failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDownloadReport(t){let e=this._payload,i=e?.status_entity_id||this._config.entity,n=e?.selected_run,s=e?.labels||{};if(!(!this._hass||!n||this._downloading)){this._downloading=!0,this._feedbackText=s.downloading||"Preparing report\u2026",this._feedbackKind="";try{let l=this._exportScope==="all"&&(e?.runs?.length??0)>1,o=l?"all":n.status==="active"?"current":n.run_id,c;if(t==="zip"){let d=l?e?.export_zip_all_url||(e?.entry_id?`/api/kraut_control/export_zip/${e.entry_id}/all`:""):n.export_zip_url||e?.export_zip_url||(e?.entry_id?`/api/kraut_control/export_zip/${e.entry_id}/${n.run_id}`:"");c=(await Rr(this._hass,{url:d,growboxName:e.growbox||"Growbox",runSelection:o})).filename}else{if(!i)return;c=(await Ne(this._hass,{entityId:i,growboxName:e.growbox||"Growbox",runSelection:o,format:t})).filename}let u=(s.downloaded||"Downloaded {filename}").replace("{filename}",c);this._feedbackText="",this._feedbackKind="",et(u,{host:this,kind:"success"})}catch(l){let o=B(l);this._feedbackText=`${s.download_error||"Download failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._downloading=!1}}}_setLightbox(t){if(!this._lightbox){let e=this.shadowRoot?.activeElement||(typeof document<"u"?document.activeElement:null);this._lightboxTrigger=e}this._confirmLightboxDelete=!1,this._lightbox=t,this.updateComplete.then(()=>{this.shadowRoot?.querySelector('[data-close-lightbox="true"]')?.focus?.()})}_closeLightbox(){this._lightbox=null,this._confirmLightboxDelete=!1;let t=this._lightboxTrigger;this._lightboxTrigger=null,t&&typeof t.focus=="function"&&this.updateComplete.then(()=>t.focus())}_openSnapshotLightbox(t){let i=(this._payload?.snapshots||[])[t];if(!i||!i.image_url)return;this._enqueueMediaFetch(i.image_url,{priority:!0});let s=(this._payload?.labels||{}).day_prefix||"Day",l=Wt(i),o=Gt(i.captured_at,this._resolvedLang());this._setLightbox({path:i.image_url,filePath:i.file_path||null,title:`${s} ${i.run_day} \xB7 ${i.phase_label}`,subtitle:[o,l].filter(Boolean).join(" \xB7 "),snapshotIndex:t})}_openPhotoUrlLightbox(t){if(!t.image_url)return;let i=(this._payload?.snapshots||[]).findIndex(c=>c.image_url===t.image_url);if(i>=0){this._openSnapshotLightbox(i);return}this._enqueueMediaFetch(t.image_url,{priority:!0});let s=(this._payload?.labels||{}).day_prefix||"Day",l=Wt(t),o=Gt(t.timestamp_utc,this._resolvedLang());this._setLightbox({path:t.image_url,filePath:t.file_path||t.snapshot_path||null,title:`${s} ${t.run_day??1} \xB7 ${t.phase_label}`,subtitle:[o,l].filter(Boolean).join(" \xB7 "),snapshotIndex:null})}_openTimelapseLightbox(t){if(!t.timelapse_url)return;this._enqueueMediaFetch(t.timelapse_url,{priority:!0});let e=this._payload?.labels||{};this._setLightbox({path:t.timelapse_url,filePath:null,title:`${e.timelapse_title||"Run Timelapse"} \xB7 ${t.run_id}`,subtitle:`${t.snapshot_count} ${e.photos_unit||"photos"}`,snapshotIndex:null})}_stepLightbox(t){let e=this._lightbox,i=this._payload?.snapshots||[];if(!e||e.snapshotIndex==null||i.length<2)return;let n=(e.snapshotIndex+t+i.length)%i.length;this._openSnapshotLightbox(n)}_runOptionLabel(t,e){let i=t.status==="active"?e.status_active||"Active":e.status_completed||"Archived",n=t.run_name?` \u2014 ${t.run_name}`:"";return`${t.run_id}${n} (${i} \xB7 ${t.total_days} ${e.days_unit||"d"})`}_geneticsLabel(t,e){let i=String(t||"").trim().toLowerCase();return i?i==="autoflower"?e.genetics_autoflower||"Autoflower":i==="photoperiod"?e.genetics_photoperiod||"Photoperiod":t||null:null}_shiftCalendarMonth(t){let e=new Date(this._calendarYear,this._calendarMonth0+t,1);this._calendarYear=e.getFullYear(),this._calendarMonth0=e.getMonth()}_toggleDaySelection(t){this._selectedDateKey=this._selectedDateKey===t?null:t}_togglePhaseSelection(t){this._selectedPhaseFilter=this._selectedPhaseFilter===t?null:t}_renderEditRunPanel(t,e){return Vi({open:this._editRunOpen,draft:this._runDraft,saving:this._savingRun,run:t,labels:e,onClose:()=>{this._editRunOpen=!1},onUpdateField:(i,n)=>{this._runDraft&&(this._runDraft={...this._runDraft,[i]:n})},onSubmit:i=>{this._onSaveRunMetadata(i)}})}_renderComposer(t,e,i){return Ji({open:this._composerOpen,payload:t,run:e,entityId:t.status_entity_id||this._config.entity,category:this._category,noteText:this._noteText,noteTimestamp:this._noteTimestamp,photoMode:this._photoMode,submitting:this._submitting,labels:i,onClose:()=>{this._composerOpen=!1},onCategoryChange:n=>{this._category=n},onNoteTextChange:n=>{this._noteText=n},onNoteTimestampChange:n=>{this._noteTimestamp=n,n.trim()&&(this._photoMode="none")},onPhotoModeToggle:n=>{this._photoMode=this._photoMode===n?"none":n},onSubmit:n=>{this._onSubmitEntry(n)}})}_renderMacroTimeline(t,e){return ea({model:t,lang:this._resolvedLang(),labels:e,calendarOpen:this._calendarOpen,calendarYear:this._calendarYear,calendarMonth0:this._calendarMonth0,selectedPhaseFilter:this._selectedPhaseFilter,selectedDateKey:this._selectedDateKey,onToggleCalendar:()=>{this._calendarOpen=!this._calendarOpen},onTogglePhase:i=>this._togglePhaseSelection(i),onToggleDay:i=>this._toggleDaySelection(i),onShiftCalendarMonth:i=>this._shiftCalendarMonth(i)})}_renderDaySummary(t,e){return ra({bucket:t,allSnapshots:this._payload?.snapshots||[],mediaUrls:this._mediaUrls,lang:this._resolvedLang(),labels:e,onClearDayFilter:()=>{this._selectedDateKey=null},onOpenSnapshot:i=>this._openSnapshotLightbox(i),onImageError:i=>this._onImageError(i)})}_renderGallery(t,e,i,n){return ia({payload:t,run:e,snapshots:i,mediaUrls:this._mediaUrls,capturingSnapshot:this._capturingSnapshot,labels:n,onCaptureSnapshotNow:()=>{this._onCaptureSnapshotNow()},onOpenTimelapse:s=>this._openTimelapseLightbox(s),onOpenSnapshot:s=>this._openSnapshotLightbox(s),onImageError:s=>this._onImageError(s)})}_renderTimelineItem(t,e,i){let n=this._resolvedLang(),s=Gt(t.timestamp_utc,n),l=i.day_prefix||"Day",o=Wt(t),c=t.image_url?this._mediaUrls[t.image_url]:null;if(t.kind==="phase"){let f=t.duration_days!=null?`${t.duration_days} ${i.days_unit||"d"}`:i.phase_ongoing||"ongoing";return p`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:sprout-outline"></ha-icon>
                ${t.phase_label} · ${f}
              </span>
              <span>${s}</span>
            </div>
            ${t.custom_recipe_name?p`<div class="jr-climate-line">
                  ${i.recipe_label||"Recipe"}: ${t.custom_recipe_name}
                </div>`:m}
          </div>
        </div>
      `}if(t.kind==="snapshot"){let f=t.file_path||"",y=!!f&&this._confirmDeleteSnapshotPath===f;return p`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
                ${l} ${t.run_day??1} · ${t.phase_label}
              </span>
              <span class="jr-item-right">
                <span>${s}</span>
                ${f?p`
                      <button
                        type="button"
                        class="jr-icon-btn is-danger"
                        data-delete-snapshot=${f}
                        aria-label=${i.delete_snapshot_btn||"Delete photo"}
                        title=${i.delete_snapshot_btn||"Delete photo"}
                        @click=${()=>{this._confirmDeleteSnapshotPath=y?null:f}}
                      >
                        <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      </button>
                    `:m}
              </span>
            </div>
            ${o?p`<div class="jr-climate-line">${o}</div>`:m}
            ${y?p`
                  <div class="jr-confirm-bar" data-confirm-delete-snapshot=${f}>
                    <span>${i.confirm_delete_snapshot||"Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._confirmDeleteSnapshotPath=null}}
                      >
                        ${i.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-snapshot-yes=${f}
                        ?disabled=${this._submitting}
                        @click=${()=>this._onDeleteSnapshot(f)}
                      >
                        ${i.confirm_yes||"Delete"}
                      </button>
                    </span>
                  </div>
                `:m}
          </div>
          ${t.image_url?p`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${t.image_url}
                  aria-label=${i.open_photo||"Open photo"}
                  @click=${()=>this._openPhotoUrlLightbox(t)}
                >
                  ${c?p`<img
                        src=${c}
                        alt=${t.phase_label}
                        @error=${()=>this._onImageError(t.image_url)}
                      />`:p`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
                </button>
              `:m}
        </div>
      `}let u=ae[t.category||"note"]||"#607d8b",d=t.entry_id||"",h=!!d&&this._editingEntry?.entryId===d,g=!!d&&this._confirmDeleteEntryId===d,b=e.categories||[];return p`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${u}"
        data-timeline-kind="journal"
        data-entry-id=${d||m}
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${u}"></span>
              ${t.category_label||t.category} · ${l} ${t.run_day??1} ·
              ${t.phase_label}
            </span>
            <span class="jr-item-right">
              <span>${s}</span>
              ${d?p`
                    <button
                      type="button"
                      class="jr-icon-btn"
                      data-edit-entry=${d}
                      aria-label=${i.edit_entry_btn||"Edit entry"}
                      title=${i.edit_entry_btn||"Edit entry"}
                      @click=${()=>{h?this._editingEntry=null:this._startEditEntry(t)}}
                    >
                      <ha-icon icon="mdi:pencil-outline"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="jr-icon-btn is-danger"
                      data-delete-entry=${d}
                      aria-label=${i.delete_entry_btn||"Delete entry"}
                      title=${i.delete_entry_btn||"Delete entry"}
                      @click=${()=>{this._editingEntry=null,this._confirmDeleteEntryId=g?null:d}}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    </button>
                  `:m}
            </span>
          </div>

          ${h&&this._editingEntry?p`
                <form
                  class="jr-panel"
                  data-edit-entry-form=${d}
                  @submit=${this._onSaveEntryEdit}
                >
                  <div class="jr-cat-pills">
                    ${b.map(f=>{let y=ae[f.id]||"#607d8b",L=this._editingEntry?.category===f.id;return p`
                        <button
                          type="button"
                          class="jr-cat-pill ${L?"is-selected":""}"
                          style="--cat-color: ${y}"
                          data-edit-cat=${f.id}
                          @click=${()=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,category:f.id})}}
                        >
                          <span class="jr-dot"></span>
                          ${f.label}
                        </button>
                      `})}
                  </div>
                  <textarea
                    class="jr-textarea"
                    data-edit-text=${d}
                    maxlength="1000"
                    .value=${this._editingEntry.text}
                    @input=${f=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,text:f.target.value})}}
                  ></textarea>
                  <div class="jr-field">
                    <label>${i.date_time_label||"Date & time"}</label>
                    <input
                      class="jr-input"
                      type="datetime-local"
                      data-edit-ts=${d}
                      .value=${this._editingEntry.timestampLocal}
                      @input=${f=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,timestampLocal:f.target.value})}}
                    />
                  </div>
                  <div class="jr-composer-foot">
                    <div class="jr-form-btns">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._editingEntry=null}}
                      >
                        ${i.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="submit"
                        class="jr-submit-btn"
                        data-save-entry-edit=${d}
                        ?disabled=${this._submitting||!this._editingEntry.text.trim()}
                      >
                        ${i.save_changes_btn||"Save changes"}
                      </button>
                    </div>
                  </div>
                </form>
              `:p`<div class="jr-item-text">${t.text}</div>`}

          ${o?p`<div class="jr-climate-line">${o}</div>`:m}

          ${g?p`
                <div class="jr-confirm-bar" data-confirm-delete-entry=${d}>
                  <span>${i.confirm_delete_entry||"Delete this journal entry?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${()=>{this._confirmDeleteEntryId=null}}
                    >
                      ${i.cancel_btn||"Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-entry-yes=${d}
                      ?disabled=${this._submitting}
                      @click=${()=>this._onDeleteEntry(d)}
                    >
                      ${i.confirm_yes||"Delete"}
                    </button>
                  </span>
                </div>
              `:m}
        </div>
        ${t.image_url?p`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${t.image_url}
                aria-label=${i.open_photo||"Open photo"}
                @click=${()=>this._openPhotoUrlLightbox(t)}
              >
                ${c?p`<img
                      src=${c}
                      alt=${t.phase_label}
                      @error=${()=>this._onImageError(t.image_url)}
                    />`:p`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
              </button>
            `:m}
      </div>
    `}_renderLightbox(t){return Zi({lightbox:this._lightbox,snapshots:this._payload?.snapshots||[],mediaUrls:this._mediaUrls,confirmDelete:this._confirmLightboxDelete,submitting:this._submitting,labels:t,onClose:()=>this._closeLightbox(),onToggleConfirmDelete:()=>{this._confirmLightboxDelete=!this._confirmLightboxDelete},onCancelDelete:()=>{this._confirmLightboxDelete=!1},onConfirmDelete:e=>{this._onDeleteSnapshot(e)},onStep:e=>this._stepLightbox(e),onImageError:e=>this._onImageError(e)})}render(){let t=this._payload,e=t?.labels||{},i=this._config.show_header!==!1;if(this._error)return p`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;if(!t)return p`<ha-card><div class="jr-empty">${e.loading||"Loading journal\u2026"}</div></ha-card>`;if(!t.found||!t.selected_run)return p`
        <ha-card>
          <div class="jr-empty">
            ${t.empty_message||e.empty_no_growbox||"No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;let n=t.selected_run,s=t.runs||[n],l=Xi(n,t.phases,t.snapshots,t.timeline),o=this._selectedDateKey?l.daysByDate.get(this._selectedDateKey):void 0,u=(t.timeline||[]).filter(M=>!(this._filter!=="all"&&M.kind!==this._filter||this._selectedPhaseFilter&&M.phase!==this._selectedPhaseFilter||this._selectedDateKey&&Yt(M.timestamp_utc)!==this._selectedDateKey)),d=this._newestFirst?u:[...u].reverse(),h=this._downloading||!(t.status_entity_id||this._config.entity),g=!!(n.export_zip_url||t.export_zip_url||t.entry_id),b=this._geneticsLabel(n.genetics_type,e),f=String(n.genetics_type||"").trim().toLowerCase()==="autoflower",y=[];n.cultivar&&y.push(p`<span class="jr-meta-item"><strong>${n.cultivar}</strong></span>`),n.breeder&&y.push(p`<span class="jr-meta-item">${n.breeder}</span>`),typeof n.plant_count=="number"&&n.plant_count>0&&y.push(p`<span class="jr-meta-item">${n.plant_count} ${e.plants_unit||"plants"}</span>`),n.substrate_note&&y.push(p`<span class="jr-meta-item">${n.substrate_note}</span>`);let L=this._selectedPhaseFilter?l.segments.find(M=>M.phase===this._selectedPhaseFilter)?.phaseLabel||this._selectedPhaseFilter:null;return p`
      <ha-card>
        ${i?p`
              <div class="jr-header">
                <div class="jr-title">
                  <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  ${e.title||"Grow Journal & Timeline"} · ${t.growbox}
                </div>
              </div>
            `:m}

        <div class="jr-toolbar">
          <div class="jr-run-controls">
            <select
              class="jr-select kc-select"
              id="jr-run-select"
              aria-label=${e.run_switcher_label||"Select grow run"}
              .value=${n.run_id}
              @change=${this._onRunSwitch}
            >
              ${s.map(M=>p`
                  <option value=${M.run_id} ?selected=${M.run_id===n.run_id}>
                    ${this._runOptionLabel(M,e)}
                  </option>
                `)}
            </select>

            <button
              type="button"
              class="jr-chip-btn ${this._editRunOpen?"is-active":""}"
              data-toggle-edit-run="true"
              aria-expanded=${this._editRunOpen?"true":"false"}
              @click=${()=>this._toggleEditRun(n)}
            >
              <ha-icon icon="mdi:pencil-outline"></ha-icon>
              ${e.edit_run_btn||"Edit run"}
            </button>
          </div>

          <div class="jr-actions-right">
            <button
              type="button"
              class="jr-chip-btn is-primary"
              data-toggle-composer="true"
              aria-expanded=${this._composerOpen?"true":"false"}
              @click=${()=>this._toggleComposer(n)}
            >
              <ha-icon icon=${this._composerOpen?"mdi:minus":"mdi:plus"}></ha-icon>
              ${e.new_entry_btn||"New entry"}
            </button>

            <div class="jr-dl-group">
              ${s.length>1?p`
                    <button
                      type="button"
                      class="jr-chip-btn ${this._exportScope==="all"?"is-active":""}"
                      data-export-scope="true"
                      aria-pressed=${this._exportScope==="all"?"true":"false"}
                      @click=${()=>{this._exportScope=this._exportScope==="all"?"run":"all"}}
                    >
                      ${this._exportScope==="all"?e.export_scope_all||"All runs":e.export_scope_run||"This run"}
                    </button>
                  `:m}
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="markdown"
                ?disabled=${h}
                @click=${()=>this._onDownloadReport("markdown")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                MD
              </button>
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="json"
                ?disabled=${h}
                @click=${()=>this._onDownloadReport("json")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                JSON
              </button>
              ${g?p`
                    <button
                      type="button"
                      class="jr-chip-btn"
                      data-journal-export="zip"
                      ?disabled=${this._downloading}
                      @click=${()=>this._onDownloadReport("zip")}
                    >
                      <ha-icon icon="mdi:folder-zip-outline"></ha-icon>
                      ${e.export_zip_btn||"ZIP"}
                    </button>
                    <kc-tooltip
                      label=${e.export_zip_btn||"ZIP"}
                      text=${e.export_zip_tooltip||"ZIP bundle with Markdown, JSON, photos & timelapse"}
                    ></kc-tooltip>
                  `:m}
            </div>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${n.status==="active"?"is-active-run":""}">
            <ha-icon
              icon=${n.status==="active"?"mdi:check-circle-outline":"mdi:archive-check-outline"}
            ></ha-icon>
            ${n.status==="active"?n.active_phase_label||e.status_active||"Active":e.status_completed||"Archived"}
          </span>
          ${b?p`
                <span
                  class="jr-kpi is-genetics ${f?"is-auto":""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(n.genetics_type||"")}
                >
                  <ha-icon
                    icon=${f?"mdi:sprout":"mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${b}
                </span>
              `:m}
          <span class="jr-kpi">${e.day_prefix||"Day"} ${n.total_days}</span>
          ${n.flower_days>0?p`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:flower-outline"></ha-icon>
                  ${n.flower_days} ${e.days_unit||"d"}
                </span>
              `:m}
          <span class="jr-kpi">
            <ha-icon icon="mdi:flash-outline"></ha-icon>
            ${n.total_energy_kwh} kWh
          </span>
          ${typeof n.dry_yield_grams=="number"&&n.dry_yield_grams>0?p`
                <span class="jr-kpi" data-yield-badge="true">
                  <ha-icon icon="mdi:scale-balance"></ha-icon>
                  ${n.dry_yield_grams} ${e.yield_unit||"g dry"}
                </span>
              `:m}
          ${typeof n.yield_grams_per_kwh=="number"&&Number.isFinite(n.yield_grams_per_kwh)?p`
                <span class="jr-kpi is-efficiency" data-efficiency-badge="true">
                  ${n.yield_grams_per_kwh.toFixed(2)} g/kWh
                </span>
              `:m}
          ${n.average_stability_score!=null?p`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:shield-check-outline"></ha-icon>
                  ${n.average_stability_score}%
                </span>
              `:m}
          <span class="jr-kpi">
            <ha-icon icon="mdi:note-text-outline"></ha-icon>
            ${n.journal_count}
          </span>
          <span class="jr-kpi">
            <ha-icon icon="mdi:camera-outline"></ha-icon>
            ${n.snapshot_count}
          </span>
        </div>

        ${y.length?p`<div class="jr-meta-line" data-run-meta-line="true">${y}</div>`:m}

        ${this._renderEditRunPanel(n,e)}
        ${this._renderComposer(t,n,e)}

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

        ${this._renderMacroTimeline(l,e)}
        ${this._renderDaySummary(o,e)}

        ${n.notes?p`<div class="jr-run-notes">
              <strong>${e.closing_notes||"Closing notes"}:</strong> ${n.notes}
            </div>`:m}

        ${this._renderGallery(t,n,t.snapshots||[],e)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${[["all",e.filter_all||"All"],["journal",e.filter_notes||"Notes"],["phase",e.filter_phases||"Phases"],["snapshot",e.filter_photos||"Photos"]].map(([M,R])=>p`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter===M?"is-active":""}"
                  data-filter=${M}
                  aria-pressed=${this._filter===M?"true":"false"}
                  @click=${()=>{this._filter=M}}
                >
                  ${R}
                </button>
              `)}
            ${L?p`
                  <button
                    type="button"
                    class="jr-chip-btn is-active"
                    data-clear-phase-filter="true"
                    @click=${()=>{this._selectedPhaseFilter=null}}
                  >
                    ${L} ✕
                  </button>
                `:m}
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

        ${d.length?p`
              <div class="jr-timeline">
                ${d.map(M=>this._renderTimelineItem(M,t,e))}
              </div>
            `:p`<div class="jr-empty">${e.empty_timeline||"No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(e)}
    `}};J("kraut-control-journal-card",cr);rt({type:"kraut-control-journal-card",name:"KrautControl Grow Journal & Photo Timeline",description:"Run switcher, editable run metadata, backdatable grow notes with automatic climate context, two-level interactive phase/calendar timeline, authenticated camera snapshot gallery, and MD/JSON/ZIP downloads.",preview:!0});
