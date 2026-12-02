import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveFolderLookupQuery,
  buildGoogleDrivePreviewUrl,
  classifyDocumentViewerKind,
  escapeDriveQueryString,
  formatDriveDateFolder,
  formatFileSize,
  getFileTypeBadge,
  isValidDriveId,
  PROSMACK_DRIVE_ROOT_FOLDER_ID,
  resolveEmployeeDateProjectPath,
  resolveProjectDriveFolderName,
  sanitizeDriveFolderName,
} from './driveHelpers';

test('formatDriveDateFolder formats local day as DD-MM-YYYY', () => {
  const d = new Date(2026, 10, 30, 14, 30, 0); // Nov 30, 2026
  assert.equal(formatDriveDateFolder(d), '30-11-2026');

  const d2 = new Date(2026, 0, 5, 9, 0, 0); // Jan 5, 2026
  assert.equal(formatDriveDateFolder(d2), '05-01-2026');
});

test('sanitizeDriveFolderName removes forbidden path characters and falls back cleanly', () => {
  assert.equal(sanitizeDriveFolderName('  Kavin / Raj: *Lead*  '), 'Kavin Raj Lead');
  assert.equal(sanitizeDriveFolderName('   '), 'Project');
});

test('resolveProjectDriveFolderName uses project name only and falls back to task title for generic client names', () => {
  assert.equal(resolveProjectDriveFolderName('Alpha Launch / 2026', 'Homepage UI'), 'Alpha Launch 2026');
  assert.equal(resolveProjectDriveFolderName('Prosmack Client', 'Brand Guidelines Deck'), 'Brand Guidelines Deck');
  assert.equal(resolveProjectDriveFolderName('', 'Q4 Video Campaign'), 'Q4 Video Campaign');
  assert.equal(resolveProjectDriveFolderName('', ''), 'General Project');
});

test('resolveEmployeeDateProjectPath builds Employee Name / DD-MM-YYYY / Project Name hierarchy', () => {
  const d = new Date(2026, 11, 2, 10, 15, 0); // Dec 2, 2026
  const pathInfo = resolveEmployeeDateProjectPath('Kavya / Design', 'Alpha Launch', 'Hero Banner', d);
  assert.deepEqual(pathInfo, {
    employeeFolder: 'Kavya Design',
    dateFolder: '02-12-2026',
    projectFolder: 'Alpha Launch',
    fullPath: 'Kavya Design / 02-12-2026 / Alpha Launch',
  });

  const fallback = resolveEmployeeDateProjectPath('', 'Prosmack Client', 'Client Pitch Deck', d);
  assert.deepEqual(fallback, {
    employeeFolder: 'Employee',
    dateFolder: '02-12-2026',
    projectFolder: 'Client Pitch Deck',
    fullPath: 'Employee / 02-12-2026 / Client Pitch Deck',
  });
});

test('escapeDriveQueryString and buildDriveFolderLookupQuery escape quotes safely', () => {
  assert.equal(escapeDriveQueryString("O'Connor\\Desk"), "O\\'Connor\\\\Desk");
  const query = buildDriveFolderLookupQuery("O'Connor", PROSMACK_DRIVE_ROOT_FOLDER_ID);
  assert.equal(
    query,
    `name = 'O\\'Connor' and mimeType = 'application/vnd.google-apps.folder' and '${PROSMACK_DRIVE_ROOT_FOLDER_ID}' in parents and trashed = false`
  );
});

test('isValidDriveId and buildGoogleDrivePreviewUrl reject invalid or unsafe IDs', () => {
  assert.equal(isValidDriveId(PROSMACK_DRIVE_ROOT_FOLDER_ID), true);
  assert.equal(isValidDriveId('short'), false);
  assert.equal(isValidDriveId('bad/id?foo=bar'), false);
  assert.equal(
    buildGoogleDrivePreviewUrl(PROSMACK_DRIVE_ROOT_FOLDER_ID),
    `https://drive.google.com/file/d/${PROSMACK_DRIVE_ROOT_FOLDER_ID}/preview`
  );
  assert.equal(buildGoogleDrivePreviewUrl('javascript:alert(1)'), null);
});

test('classifyDocumentViewerKind routes images, zip, pdf, doc, docx, excel, video, audio, text', () => {
  assert.equal(classifyDocumentViewerKind('banner.png', 'image/png'), 'image');
  assert.equal(classifyDocumentViewerKind('bundle.zip', 'application/zip'), 'zip');
  assert.equal(classifyDocumentViewerKind('contract.pdf', 'application/pdf'), 'pdf');
  assert.equal(classifyDocumentViewerKind('proposal.docx', ''), 'docx');
  assert.equal(classifyDocumentViewerKind('legacy.doc', 'application/msword'), 'office_embed');
  assert.equal(classifyDocumentViewerKind('budget.xlsx', ''), 'spreadsheet');
  assert.equal(classifyDocumentViewerKind('export.xls', ''), 'spreadsheet');
  assert.equal(classifyDocumentViewerKind('sheet.csv', 'text/csv'), 'spreadsheet');
  assert.equal(classifyDocumentViewerKind('clip.mp4', 'video/mp4'), 'video');
  assert.equal(classifyDocumentViewerKind('notes.txt', 'text/plain'), 'text');
  assert.equal(classifyDocumentViewerKind('archive.7z', 'application/octet-stream'), 'binary');
});

test('formatFileSize and getFileTypeBadge format arbitrary sizes accurately', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(10 * 1024 * 1024), '10.0 MB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024 * 1024), '2.5 GB');
  assert.equal(getFileTypeBadge('deliverables.zip'), 'ZIP');
  assert.equal(getFileTypeBadge('report.xlsx'), 'XLSX');
});
