/**
 * Shadow-DOM stylesheet for custom:kraut-control-field-guide-card (mounted once).
 */

export const FIELD_GUIDE_STYLES = `
:host { display: block; }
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
  border: 1px solid var(--divider-color, rgba(127,127,127,0.3));
  border-radius: 999px;
  overflow: hidden;
}
.lang-btn {
  border: 0;
  background: transparent;
  color: var(--secondary-text-color);
  padding: 5px 12px;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}
.lang-btn.active {
  background: var(--primary-color, #03a9f4);
  color: var(--text-primary-color, #fff);
}
.tab-bar {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--divider-color, rgba(127,127,127,0.25));
  padding-bottom: 10px;
  margin-bottom: 14px;
}
.tab-btn {
  border: 1px solid var(--divider-color, rgba(127,127,127,0.3));
  background: transparent;
  color: var(--primary-text-color);
  border-radius: 999px;
  padding: 7px 14px;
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
.pill-row, .preset-row, .status-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}
.pill, .mini-btn {
  border: 1px solid var(--divider-color, rgba(127,127,127,0.3));
  background: var(--secondary-background-color, rgba(127,127,127,0.08));
  color: var(--primary-text-color);
  border-radius: 10px;
  padding: 7px 11px;
  font-size: 0.83rem;
  cursor: pointer;
  text-align: left;
}
.mini-btn { padding: 5px 10px; font-size: 0.78rem; }
.pill.active, .mini-btn.active {
  border-color: var(--primary-color, #03a9f4);
  background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  font-weight: 600;
}
.result-box, .panel-card, .chapter-card {
  border: 1px solid var(--divider-color, rgba(127,127,127,0.28));
  border-radius: 12px;
  padding: 14px;
  background: var(--secondary-background-color, rgba(127,127,127,0.05));
}
.result-box { margin-top: 10px; }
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
.result-title, .panel-title {
  font-size: 1.02rem;
  font-weight: 600;
}
.panel-title { margin-bottom: 10px; }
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
.clean-list li { margin-bottom: 4px; }
.result-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--divider-color, rgba(127,127,127,0.22));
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
.link-btn:hover { text-decoration: underline; }
.badge {
  display: inline-block;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 600;
}
.badge-accent {
  background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
  color: var(--primary-text-color);
}
.badge-ok {
  background: rgba(76, 175, 80, 0.2);
  color: var(--success-color, #4caf50);
}
.badge-info {
  background: rgba(33, 150, 243, 0.2);
  color: var(--info-color, #2196f3);
}
.badge-warn {
  background: rgba(255, 152, 0, 0.22);
  color: var(--warning-color, #ff9800);
}
.badge-danger {
  background: rgba(244, 67, 54, 0.22);
  color: var(--error-color, #f44336);
}
.calc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
}
.slider-row {
  display: flex;
  justify-content: space-between;
  font-size: 0.84rem;
  margin-top: 8px;
}
input[type="range"] {
  width: 100%;
  accent-color: var(--primary-color, #03a9f4);
  margin: 4px 0 2px;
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
  border: 1px solid var(--divider-color, rgba(127,127,127,0.22));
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
.table-wrap { overflow-x: auto; }
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.84rem;
}
th, td {
  padding: 7px 8px;
  text-align: left;
  border-bottom: 1px solid var(--divider-color, rgba(127,127,127,0.22));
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
  border: 1px solid var(--divider-color, rgba(127,127,127,0.35));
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
  gap: 8px;
  margin-bottom: 6px;
  font-size: 0.94rem;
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
  border: 1px solid var(--divider-color, rgba(127,127,127,0.22));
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
  border-top: 1px solid var(--divider-color, rgba(127,127,127,0.2));
}
.deviation-tent {
  font-size: 0.86rem;
  font-weight: 700;
  margin-bottom: 4px;
}
.card-footer {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--divider-color, rgba(127,127,127,0.2));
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
  border: 1px solid var(--divider-color, rgba(127,127,127,0.35));
  background: var(--secondary-background-color, rgba(127,127,127,0.08));
  color: var(--primary-text-color);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 0.8rem;
  font-weight: 600;
}
.live-box, .live-diag-box {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
  background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
}
.live-diag-box { margin: 6px 0 8px; }
.live-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}
.live-chip {
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--ha-card-background, var(--card-background-color, rgba(127,127,127,0.08)));
  border: 1px solid var(--divider-color, rgba(127,127,127,0.2));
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
  border: 1px solid var(--divider-color, rgba(127,127,127,0.25));
  background: var(--secondary-background-color, rgba(127,127,127,0.06));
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
.ai-input-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.ai-result-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--divider-color, rgba(127,127,127,0.28));
  background: var(--ha-card-background, var(--card-background-color, rgba(127,127,127,0.06)));
}
.ai-pre {
  margin: 0;
  white-space: pre-wrap;
  font-family: inherit;
  font-size: 0.84rem;
  line-height: 1.45;
}
`;
