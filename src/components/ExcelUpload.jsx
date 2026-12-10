import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../supabase';
import { FaFileExcel, FaDownload, FaExclamationTriangle, FaListOl } from 'react-icons/fa';

const ExcelUpload = ({ onUploadComplete }) => {
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [fullSync, setFullSync] = useState(false);

  const expectedColumns = [
    { name: 'Ad', required: true, desc: 'Öğrencinin adı (Zorunlu)' },
    { name: 'Soyad', required: true, desc: 'Öğrencinin soyadı (Zorunlu)' },
    { name: 'Sınıf', required: true, desc: 'Sınıf seviyesi örn: 5, 9, 10, 11, 12 (Zorunlu)' },
    { name: 'Şube', required: false, desc: 'Şube harfi örn: A, B, C, L' },
    { name: 'Öğrenci No', required: false, desc: 'Okul öğrenci numarası' },
    { name: 'Alan', required: false, desc: 'Öğrenim alanı örn: Sayısal, Eşit Ağırlık' },
    { name: 'Cinsiyet', required: false, desc: 'Kız / Erkek' },
    { name: '2. Dil', required: false, desc: 'İkinci yabancı dil örn: Almanca, Fransızca' },
    { name: 'İngilizce Seviyesi', required: false, desc: 'Core / Extended' }
  ];

  const normalizeText = (val) => {
    try {
      return String(val ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLocaleLowerCase('tr-TR');
    } catch {
      return String(val ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    }
  };

  const normalizeCell = (val) =>
    String(val ?? '')
      .trim()
      .replace(/\s+/g, ' ');

  const getNameKey = (firstName, lastName) =>
    `${normalizeText(firstName)}__${normalizeText(lastName)}`;

  const pickField = (row, keys) => {
    if (!row || typeof row !== 'object') return '';
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        const val = row[key];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          return String(val).trim();
        }
      }
    }
    return '';
  };

  const handleDownloadTemplate = () => {
    try {
      const templateData = [
        {
          'Ad': 'Ahmet',
          'Soyad': 'Yılmaz',
          'Sınıf': '9',
          'Şube': 'A',
          'Öğrenci No': '1045',
          'Alan': 'Sayısal',
          'Cinsiyet': 'Erkek',
          '2. Dil': 'Almanca',
          'İngilizce Seviyesi': 'Core'
        }
      ];

      const worksheet = XLSX.utils.json_to_sheet(templateData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Öğrenci_Şablonu');
      XLSX.writeFile(workbook, 'Ogrenci_Yukleme_Sablonu.xlsx');
    } catch (err) {
      console.error('Şablon indirme hatası:', err);
      setMessage('Şablon indirilemedi: ' + err.message);
    }
  };

  const handleFileUpload = (event) => {
    const file = event?.target?.files?.[0];
    if (!file) return;

    setUploading(true);
    setMessage('Excel dosyası okunuyor ve işleniyor...');

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const rawBuffer = e?.target?.result;
        if (!rawBuffer) throw new Error('Dosya içeriği okunamadı.');

        const data = new Uint8Array(rawBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook?.SheetNames?.[0];
        if (!firstSheetName) throw new Error('Excel sayfası bulunamadı.');

        const firstSheet = workbook.Sheets[firstSheetName];
        const jsonData = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });

        if (!Array.isArray(jsonData) || jsonData.length === 0) {
          setMessage('Excel dosyası boş.');
          setUploading(false);
          return;
        }

        const { data: dbStudents, error: fetchError } = await supabase
          .from('students')
          .select('*');

        if (fetchError) throw fetchError;

        const dbByNameMap = new Map();
        (dbStudents || []).forEach((st) => {
          const key = getNameKey(st.first_name, st.last_name);
          if (key && key !== '__') {
            if (!dbByNameMap.has(key)) dbByNameMap.set(key, []);
            dbByNameMap.get(key).push(st);
          }
        });

        let plannedInsert = 0;
        let plannedUpdate = 0;
        let plannedDelete = 0;
        const matchedDbIds = new Set();
        const operations = [];

        for (const row of jsonData) {
          const firstName = pickField(row, ['Ad', 'Adı', 'first_name', 'firstName']);
          const lastName = pickField(row, ['Soyad', 'Soyadı', 'last_name', 'lastName']);
          if (!firstName || !lastName) continue;

          const rawStudentNo = pickField(row, [
            'Öğrenci No',
            'Öğrenci Numarası',
            'Okul Numarası',
            'No',
            'student_no',
            'studentNo'
          ]);
          let gradeVal = pickField(row, ['Sınıf', 'Sınıfı', 'grade']);
          let classVal = pickField(row, ['Şube', 'Şubesi', 'class']);

          if (!gradeVal && classVal.includes(' ')) {
            const parts = classVal.split(' ');
            gradeVal = parts[0];
            classVal = parts.slice(1).join(' ');
          }

          const rawSecondLang = pickField(row, ['2. Dil', '2.Dil', 'İkinci Dil', 'Yabancı Dil Bilgisi', 'second_lang']);
          const rawEnglishLevel = pickField(row, ['İngilizce Seviyesi', 'İngilizce Seviye', 'İngilizce', 'english_level']);

          const incomingData = {
            first_name: normalizeCell(firstName),
            last_name: normalizeCell(lastName),
            grade: normalizeCell(gradeVal),
            class: normalizeCell(classVal),
            student_no: normalizeCell(rawStudentNo),
            field: normalizeCell(pickField(row, ['Alan', 'Alanı', 'field'])),
            gender: normalizeCell(pickField(row, ['Cinsiyet', 'gender'])),
            second_lang: rawSecondLang ? normalizeCell(rawSecondLang) : 'None',
            english_level: rawEnglishLevel ? normalizeCell(rawEnglishLevel) : 'Core'
          };

          const rowKey = getNameKey(incomingData.first_name, incomingData.last_name);
          const candidateMatches = dbByNameMap.get(rowKey) || [];

          const existingStudent =
            candidateMatches.find(
              (st) =>
                !matchedDbIds.has(st.id) &&
                incomingData.student_no &&
                normalizeCell(st.student_no) === incomingData.student_no
            ) ||
            candidateMatches.find(
              (st) =>
                !matchedDbIds.has(st.id) &&
                incomingData.grade &&
                normalizeCell(st.grade) === incomingData.grade
            ) ||
            candidateMatches.find((st) => !matchedDbIds.has(st.id));

          if (!existingStudent) {
            operations.push({
              type: 'insert',
              promise: supabase
                .from('students')
                .insert({
                  ...incomingData,
                  created_at: new Date().toISOString()
                })
                .select('id')
            });
            plannedInsert++;
          } else {
            matchedDbIds.add(existingStudent.id);

            const isDifferent =
              normalizeCell(existingStudent.first_name) !== incomingData.first_name ||
              normalizeCell(existingStudent.last_name) !== incomingData.last_name ||
              normalizeCell(existingStudent.grade) !== incomingData.grade ||
              normalizeCell(existingStudent.class) !== incomingData.class ||
              normalizeCell(existingStudent.student_no) !== incomingData.student_no ||
              normalizeCell(existingStudent.field) !== incomingData.field ||
              normalizeCell(existingStudent.gender) !== incomingData.gender ||
              normalizeCell(existingStudent.second_lang) !== incomingData.second_lang ||
              normalizeCell(existingStudent.english_level) !== incomingData.english_level;

            if (isDifferent) {
              operations.push({
                type: 'update',
                studentId: existingStudent.id,
                studentNo: incomingData.student_no,
                promise: supabase
                  .from('students')
                  .update(incomingData)
                  .eq('id', existingStudent.id)
                  .select('id, student_no')
              });
              plannedUpdate++;
            }
          }
        }

        if (plannedInsert === 0 && plannedUpdate === 0 && matchedDbIds.size === 0) {
          throw new Error('Excel dosyasından hiçbir öğrenci okunamadı. Sütun başlıklarını ("Ad", "Soyad", "Sınıf") kontrol edin.');
        }

        if (fullSync) {
          for (const dbSt of dbStudents || []) {
            if (!matchedDbIds.has(dbSt.id)) {
              operations.push({
                type: 'delete',
                promise: supabase.from('students').delete().eq('id', dbSt.id).select('id')
              });
              plannedDelete++;
            }
          }
        }

        let addedCount = 0;
        let updatedCount = 0;
        let deletedCount = 0;
        let failedOps = 0;
        let firstErrorMsg = '';

        if (operations.length > 0) {
          const chunkSize = 50;
          for (let i = 0; i < operations.length; i += chunkSize) {
            const chunk = operations.slice(i, i + chunkSize);
            const results = await Promise.all(chunk.map((op) => op.promise));

            results.forEach((res, idx) => {
              const opMeta = chunk[idx];
              if (res?.error) {
                failedOps++;
                if (!firstErrorMsg) firstErrorMsg = res.error.message;
                console.error('Supabase işlem hatası:', opMeta.type, res.error);
                return;
              }

              const returnedRows = Array.isArray(res?.data) ? res.data : [];
              if (opMeta.type === 'insert') {
                addedCount += returnedRows.length;
              } else if (opMeta.type === 'update') {
                if (returnedRows.length === 0) {
                  failedOps++;
                  if (!firstErrorMsg) {
                    firstErrorMsg = 'Güncelleme satırı dönmedi (RLS veya kayıt yetkisi engelliyor olabilir).';
                  }
                } else {
                  updatedCount += returnedRows.length;
                }
              } else if (opMeta.type === 'delete') {
                deletedCount += returnedRows.length;
              }
            });
          }
        }

        if (failedOps > 0) {
          setMessage(
            `İşlemde sorun oluştu (${failedOps} hata: ${firstErrorMsg}). Eklenen: ${addedCount}/${plannedInsert}, Güncellenen: ${updatedCount}/${plannedUpdate}${fullSync ? `, Silinen: ${deletedCount}/${plannedDelete}` : ''}`
          );
        } else {
          setMessage(
            `İşlem başarılı! Eklenen: ${addedCount}, Güncellenen: ${updatedCount}${fullSync ? `, Silinen: ${deletedCount}` : ''}`
          );
        }

        if (typeof onUploadComplete === 'function') {
          onUploadComplete();
        }
      } catch (err) {
        console.error('Excel işleme hatası:', err);
        setMessage('Dosya işlenirken hata oluştu: ' + (err?.message || 'Bilinmeyen hata'));
      } finally {
        setUploading(false);
        if (event?.target) event.target.value = '';
      }
    };

    reader.onerror = () => {
      setUploading(false);
      setMessage('Dosya okunurken bir hata oluştu.');
    };

    reader.readAsArrayBuffer(file);
  };

  return (
    <div style={{ margin: '1rem 0', padding: '1.2rem', border: '1px solid #cbd5e1', borderRadius: '8px', background: '#f8fafc' }}>
      <h4 style={{ margin: '0 0 0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#1e293b' }}>
        <FaFileExcel style={{ color: '#16a34a' }} /> Toplu Excel Yükleme ve Güncelleme
      </h4>

      <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', padding: '1rem', borderRadius: '6px', marginBottom: '1rem', fontSize: '0.88rem', color: '#1e3a8a' }}>
        <div style={{ fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.5rem', fontSize: '0.95rem' }}>
          <FaListOl style={{ color: '#2563eb' }} /> Excel Dosyasında Olması Gereken Sütun Sıralaması ve Adları:
        </div>
        <p style={{ margin: '0 0 0.8rem 0', color: '#334155' }}>
          Excel dosyanızın ilk satırındaki (başlıklar) sütun adları ve sırası tam olarak aşağıdaki gibi olmalıdır:
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.5rem', marginBottom: '0.8rem' }}>
          {expectedColumns.map((col, index) => (
            <div key={index} style={{ background: '#fff', padding: '0.4rem 0.6rem', borderRadius: '4px', border: '1px solid #cbd5e1', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ background: '#2563eb', color: '#fff', borderRadius: '50%', width: '20px', height: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 'bold', flexShrink: 0 }}>
                {index + 1}
              </span>
              <div style={{ overflow: 'hidden' }}>
                <strong style={{ color: '#0f172a', display: 'block' }}>{col.name}</strong>
                <span style={{ fontSize: '0.75rem', color: '#64748b' }}>{col.desc}</span>
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #bfdbfe', paddingTop: '0.6rem' }}>
          <span style={{ color: '#b91c1c', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.85rem' }}>
            <FaExclamationTriangle /> İlk 3 Sütun ("Ad", "Soyad", "Sınıf") Kesinlikle Olmalıdır!
          </span>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            style={{
              padding: '0.35rem 0.8rem',
              background: '#2563eb',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '0.82rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.3rem',
              fontWeight: 'bold',
              marginLeft: 'auto'
            }}
          >
            <FaDownload /> Örnek Excel Şablonu İndir
          </button>
        </div>
      </div>

      <div style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <input
          type="checkbox"
          id="fullSyncCheckbox"
          checked={fullSync}
          onChange={(e) => setFullSync(e.target.checked)}
          style={{ width: '16px', height: '16px', cursor: 'pointer' }}
        />
        <label htmlFor="fullSyncCheckbox" style={{ fontSize: '0.9rem', cursor: 'pointer', fontWeight: '500', color: fullSync ? '#b91c1c' : '#334155' }}>
          ⚠️ Excel listesinde yer almayan mevcut öğrencileri veritabanından tamamen sil (Tam Senkronizasyon)
        </label>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
        <label
          htmlFor="excel-upload"
          style={{
            display: 'inline-block',
            padding: '0.5rem 1rem',
            background: '#16a34a',
            color: 'white',
            borderRadius: '4px',
            cursor: 'pointer',
            fontWeight: 'bold',
            fontSize: '0.9rem'
          }}
        >
          📂 Excel Seç ve Yükle / Güncelle
        </label>
        <input
          id="excel-upload"
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={handleFileUpload}
          disabled={uploading}
          style={{ display: 'none' }}
        />
        {uploading && <span style={{ fontSize: '0.9rem', color: '#0284c7', fontWeight: 'bold' }}>İşleniyor, lütfen bekleyin...</span>}
      </div>

      {message && (
        <p style={{ marginTop: '0.8rem', fontWeight: '500', color: message.includes('hata') || message.includes('boş') || message.includes('sorun') ? '#dc2626' : '#16a34a', fontSize: '0.9rem' }}>
          {message}
        </p>
      )}
    </div>
  );
};

ExcelUpload.displayName = 'ExcelUpload';

export default ExcelUpload;
