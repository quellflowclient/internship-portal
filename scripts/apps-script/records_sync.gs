/**
 * Quellflow - Internship Portal > Google Sheet records backup (live sync, read-only)
 * ------------------------------------------------------------------------------
 * The sheet keeps a copy of the portal's students, documents and batches, refreshed every 15 minutes,
 * for college background checks and as a backup when the portal is down.
 *
 * SETUP (once):
 *  1. Portal: Vercel > Settings > Environment Variables > add RECORDS_EXPORT_SECRET (32+ random characters),
 *     Production, then redeploy.
 *  2. Google Drive > New > Google Sheets > name it "Quellflow Internship Records".
 *  3. Extensions > Apps Script > replace Code.gs with this file > Save.
 *  4. Project Settings (gear) > Script properties > add:
 *       RECORDS_URL     = https://internship.quellflow.online/api/export/records
 *       RECORDS_SECRET  = <the same value as RECORDS_EXPORT_SECRET>
 *  5. Run `setupRecordsSync` once and allow access. It syncs now and every 15 minutes.
 *     Execution log "OK - 3 students ..." = working; "401" = the secret does not match.
 *
 * The sheets "Students", "Documents" and "Batches" are rewritten on every sync: do not type in them.
 * Keep your own notes in other sheets (e.g. "Notes", "Attendance log"); the sync never touches them.
 * Contains personal data: share the spreadsheet only with the Quellflow team.
 */

var RECORD_SHEETS = {
  Students: {
    key: 'students',
    cols: [
      ['code', 'Student code'], ['name', 'Full name (as on documents)'], ['email', 'Email'], ['phone', 'Phone'],
      ['dob', 'Date of birth'], ['city', 'City'], ['college', 'College'], ['course', 'Course / branch'], ['year', 'Year'],
      ['batch', 'Batch'], ['programme', 'Course'], ['plan_days', 'Plan (days)'], ['start', 'Start'], ['end', 'End'],
      ['type', 'Type'], ['enrolment_status', 'Enrolment status'], ['state', 'Student state'], ['added', 'Added on'],
    ],
  },
  Documents: {
    key: 'documents',
    cols: [
      ['number', 'Document number'], ['student_code', 'Student code'], ['name', 'Full name'], ['document', 'Document'],
      ['status', 'Status'], ['issued', 'Issued on'], ['verify_url', 'Verify link (QR)'], ['pdf_saved', 'PDF saved locally'],
    ],
  },
  Batches: {
    key: 'batches',
    cols: [
      ['code', 'Batch'], ['kind', 'Kind'], ['programme', 'Course'], ['plan_days', 'Plan (days)'], ['status', 'Status'],
      ['start', 'Start'], ['end', 'End'], ['class_days', 'Class days'], ['students', 'Students'],
    ],
  },
};

function recordsConfig_() {
  var p = PropertiesService.getScriptProperties();
  return { url: p.getProperty('RECORDS_URL'), secret: p.getProperty('RECORDS_SECRET') };
}

/** Pulls the records from the portal and rewrites the three sheets. */
function syncRecords() {
  var cfg = recordsConfig_();
  if (!cfg.url || !cfg.secret) throw new Error('Set RECORDS_URL and RECORDS_SECRET in Script properties first.');
  var res = UrlFetchApp.fetch(cfg.url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + cfg.secret },
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  if (code !== 200) throw new Error('Portal answered ' + code + (code === 401 ? ' - the secret does not match' : '') + ': ' + res.getContentText().slice(0, 200));
  var data = JSON.parse(res.getContentText());

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(RECORD_SHEETS).forEach(function (name) {
    var def = RECORD_SHEETS[name];
    var rows = (data[def.key] || []).map(function (r) {
      return def.cols.map(function (c) { var v = r[c[0]]; return v === null || v === undefined ? '' : v; });
    });
    // A fresh tab each time (same name and position): filters, merges or tables left from an uploaded
    // Excel file can never block the rewrite.
    var old = ss.getSheetByName(name);
    var sh = ss.insertSheet(name + ' (new)', old ? old.getIndex() - 1 : ss.getNumSheets());
    if (old) ss.deleteSheet(old);
    sh.setName(name);
    var header = def.cols.map(function (c) { return c[1]; });
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground('#14263e').setFontColor('#ffffff');
    if (rows.length) {
      sh.getRange(2, 1, rows.length, header.length).setNumberFormat("@").setValues(rows);
    }
    sh.setFrozenRows(1);
  });

  var info = ss.getSheetByName('Sync') || ss.insertSheet('Sync');
  info.getRange('A1:B3').setValues([
    ['Last sync', new Date()],
    ['Portal data from', data.generated_at || ''],
    ['Rows', (data.students || []).length + ' students, ' + (data.documents || []).length + ' documents, ' + (data.batches || []).length + ' batches'],
  ]);
  Logger.log('OK - ' + (data.students || []).length + ' students, ' + (data.documents || []).length + ' documents, ' + (data.batches || []).length + ' batches');
}

/** Run once: syncs now and every 15 minutes (replaces an older trigger of this script). */
function setupRecordsSync() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncRecords') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncRecords').timeBased().everyMinutes(15).create();
  syncRecords();
}

/** Adds a menu so anyone with access can sync on demand. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Quellflow').addItem('Sync from portal now', 'syncRecords').addToUi();
}
