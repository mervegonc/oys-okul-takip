import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../supabase';
import {
  FaFileExcel,
  FaPrint,
  FaClipboardList,
  FaDoorOpen,
  FaUserCheck,
  FaUpload,
  FaTrash,
  FaCheckCircle,
  FaPlus
} from 'react-icons/fa';

const normalizeRoomKey = (val) =>
  String(val || '')
    .trim()
    .toLocaleUpperCase('tr-TR')
    .replace(/\s+/g, '-');

const extractSessionNo = (sessionText) => {
  const m = String(sessionText || '').match(/(\d+)\s*\.?\s*Seans/i);
  return m ? Number(m[1]) : 1;
};

const parseExcelDate = (val) => {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
};

const extractSurname = (fullName) => {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : (parts[0] || '');
};

const trSort = (a, b) => String(a || '').localeCompare(String(b || ''), 'tr', { sensitivity: 'base' });

const formatDateTr = (isoDate) => {
  if (!isoDate) return '-';
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
};

const CandidateExamManager = () => {
  const [activeTab, setActiveTab] = useState('attendance'); // 'upload' | 'attendance' | 'door' | 'invigilators'
  const [records, setRecords] = useState([]);
  const [invigilators, setInvigilators] = useState([]);
  const [sessionFee, setSessionFee] = useState(500);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [pageBreakPerRoom, setPageBreakPerRoom] = useState(true);

  const [filterDate, setFilterDate] = useState('2027-01-09');
  const [filterSession, setFilterSession] = useState('1');
  const [filterGrade, setFilterGrade] = useState('ALL');
  const [filterRoom, setFilterRoom] = useState('ALL');

  const [invRoomKey, setInvRoomKey] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState('Gözetmen');

  const [replaceExisting, setReplaceExisting] = useState(true);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [{ data: recData, error: recErr }, { data: invData, error: invErr }, { data: rateData }] =
        await Promise.all([
          supabase.from('candidate_exam_records').select('*').limit(10000),
          supabase.from('candidate_room_invigilators').select('*').order('room_key', { ascending: true }),
          supabase.from('candidate_invigilator_rates').select('*').limit(1)
        ]);
      if (recErr) throw recErr;
      if (invErr) throw invErr;
      setRecords(recData || []);
      setInvigilators(invData || []);
      if (rateData && rateData[0]?.session_fee != null) {
        setSessionFee(Number(rateData[0].session_fee));
      }
    } catch (e) {
      setStatusMsg(`Yükleme hatası: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleExcelUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setStatusMsg('Excel okunuyor...');

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

      const batchId = crypto.randomUUID();
      const mapped = rows
        .map((r) => {
          const fullName = String(r['Aday Adı Soyadı'] || '').trim();
          const roomRaw = String(r['Salon'] || '').trim();
          const sessionDate = parseExcelDate(r['Seans Tarihi']);
          if (!fullName || !roomRaw || !sessionDate) return null;

          return {
            batch_id: batchId,
            tc_no: String(r['TC Kimlik No'] || '').trim(),
            full_name: fullName,
            surname: extractSurname(fullName),
            exam_type: String(r['Tür'] || 'Aday').trim(),
            grade: String(r['Sınıf'] || '').trim(),
            campus: String(r['Kampüs'] || '').trim(),
            parent_name: String(r['Veli Adı Soyadı'] || '').trim(),
            parent_phone: String(r['Veli Telefonu'] || '').trim(),
            session_label: String(r['Seans'] || '').trim(),
            session_no: extractSessionNo(r['Seans']),
            session_date: sessionDate,
            time_range: String(r['Saat'] || '').trim(),
            room_raw: roomRaw,
            room_key: normalizeRoomKey(roomRaw),
            seat_no: String(r['Sıra No'] || '').trim(),
            entry_doc_status: String(r['Giriş Belgesi'] || '').trim(),
            attendance_status:
              r['Yoklama'] && String(r['Yoklama']).trim() !== 'Girilmedi'
                ? String(r['Yoklama']).trim()
                : 'Girilmedi',
            score: r['Puan'] === '' ? null : Number(r['Puan']),
            result_status: String(r['Sonuç'] || '').trim()
          };
        })
        .filter(Boolean);

      if (replaceExisting) {
        const { error: delErr } = await supabase
          .from('candidate_exam_records')
          .delete()
          .neq('id', '00000000-0000-0000-0000-000000000000');
        if (delErr) throw delErr;
      }

      const chunkSize = 500;
      for (let i = 0; i < mapped.length; i += chunkSize) {
        const chunk = mapped.slice(i, i + chunkSize);
        const { error: insErr } = await supabase.from('candidate_exam_records').insert(chunk);
        if (insErr) throw insErr;
      }

      setStatusMsg(`${mapped.length} aday kaydı ayrı tabloya aktarıldı.`);
      await loadAll();
    } catch (err) {
      setStatusMsg(`Aktarım hatası: ${err.message}`);
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  const sessionRooms = useMemo(() => {
    const map = new Map();
    records
      .filter((r) => r.session_date === filterDate && String(r.session_no) === String(filterSession))
      .forEach((r) => {
        if (!map.has(r.room_key)) {
          map.set(r.room_key, { room_key: r.room_key, room_label: r.room_raw, count: 0 });
        }
        map.get(r.room_key).count += 1;
      });
    return Array.from(map.values()).sort((a, b) => trSort(a.room_key, b.room_key));
  }, [records, filterDate, filterSession]);

  const gradesInSession = useMemo(() => {
    const set = new Set(
      records
        .filter((r) => r.session_date === filterDate && String(r.session_no) === String(filterSession))
        .map((r) => r.grade)
        .filter(Boolean)
    );
    return Array.from(set).sort((a, b) => Number(a) - Number(b));
  }, [records, filterDate, filterSession]);

  // Salon bazlı gruplanmış, soyad sıralı aday listeleri
  const roomGroups = useMemo(() => {
    const groups = new Map();
    records
      .filter((r) => {
        if (r.session_date !== filterDate) return false;
        if (String(r.session_no) !== String(filterSession)) return false;
        if (filterGrade !== 'ALL' && r.grade !== filterGrade) return false;
        if (filterRoom !== 'ALL' && r.room_key !== filterRoom) return false;
        return true;
      })
      .forEach((r) => {
        if (!groups.has(r.room_key)) {
          groups.set(r.room_key, {
            room_key: r.room_key,
            room_label: r.room_raw,
            time_range: r.time_range,
            session_label: r.session_label,
            students: []
          });
        }
        groups.get(r.room_key).students.push(r);
      });

    return Array.from(groups.values())
      .sort((a, b) => trSort(a.room_key, b.room_key))
      .map((g) => {
        const sorted = [...g.students].sort((a, b) => {
          const s = trSort(a.surname, b.surname);
          return s !== 0 ? s : trSort(a.full_name, b.full_name);
        });
        const grades = Array.from(new Set(sorted.map((s) => s.grade).filter(Boolean))).sort(
          (a, b) => Number(a) - Number(b)
        );
        const presentCount = sorted.filter((s) => s.attendance_status === 'Geldi').length;
        const absentCount = sorted.filter((s) => s.attendance_status === 'Gelmedi').length;
        const slotInv = invigilators.filter(
          (i) =>
            i.session_date === filterDate &&
            String(i.session_no) === String(filterSession) &&
            i.room_key === g.room_key
        );
        return { ...g, students: sorted, grades, presentCount, absentCount, invigilators: slotInv };
      });
  }, [records, filterDate, filterSession, filterGrade, filterRoom, invigilators]);

  const handleAttendanceChange = async (id, nextStatus) => {
    setRecords((prev) => prev.map((r) => (r.id === id ? { ...r, attendance_status: nextStatus } : r)));
    await supabase.from('candidate_exam_records').update({ attendance_status: nextStatus }).eq('id', id);
  };

  const handleAddInvigilator = async (e) => {
    e.preventDefault();
    if (!invRoomKey || !invName.trim()) return;
    const roomObj = sessionRooms.find((x) => x.room_key === invRoomKey);
    const payload = {
      session_date: filterDate,
      session_no: Number(filterSession),
      room_key: invRoomKey,
      room_label: roomObj?.room_label || invRoomKey,
      invigilator_name: invName.trim(),
      role_type: invRole
    };
    const { error } = await supabase.from('candidate_room_invigilators').insert([payload]);
    if (error) {
      setStatusMsg(`Gözetmen eklenemedi: ${error.message}`);
      return;
    }
    setInvName('');
    await loadAll();
  };

  const handleDeleteInvigilator = async (id) => {
    await supabase.from('candidate_room_invigilators').delete().eq('id', id);
    setInvigilators((prev) => prev.filter((x) => x.id !== id));
  };

  const handleToggleSign = async (inv) => {
    const nextSigned = inv.signed_at ? null : new Date().toISOString();
    await supabase.from('candidate_room_invigilators').update({ signed_at: nextSigned }).eq('id', inv.id);
    setInvigilators((prev) => prev.map((x) => (x.id === inv.id ? { ...x, signed_at: nextSigned } : x)));
  };

  const payrollSummary = useMemo(() => {
    const map = new Map();
    invigilators.forEach((inv) => {
      const key = inv.invigilator_name.trim();
      if (!map.has(key)) {
        map.set(key, { name: key, sessions: 0, signed: 0 });
      }
      const item = map.get(key);
      item.sessions += 1;
      if (inv.signed_at) item.signed += 1;
    });
    return Array.from(map.values())
      .map((x) => ({ ...x, totalFee: x.sessions * Number(sessionFee || 0) }))
      .sort((a, b) => trSort(a.name, b.name));
  }, [invigilators, sessionFee]);

  const currentSlotInvigilators = invigilators.filter(
    (i) => i.session_date === filterDate && String(i.session_no) === String(filterSession)
  );

  const tabBtnStyle = (key) => ({
    padding: '0.55rem 0.95rem',
    borderRadius: '8px',
    border: activeTab === key ? '1px solid #1e293b' : '1px solid #cbd5e1',
    background: activeTab === key ? '#1e293b' : '#ffffff',
    color: activeTab === key ? '#ffffff' : '#334155',
    fontWeight: 600,
    fontSize: '0.88rem',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.45rem'
  });

  const selectStyle = {
    padding: '0.45rem 0.7rem',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    fontWeight: 600,
    fontSize: '0.86rem',
    color: '#0f172a'
  };

  return (
    <div style={{ padding: '1.25rem', maxWidth: '1360px', margin: '0 auto', fontFamily: 'Inter, Segoe UI, sans-serif', color: '#0f172a' }}>
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .cand-print-area, .cand-print-area * { visibility: visible !important; }
          .cand-print-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          @page { size: A4 portrait; margin: 8mm; }
          .no-print { display: none !important; }
          .room-sheet {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .room-sheet.page-break {
            break-after: page;
            page-break-after: always;
          }
          .room-sheet:last-child {
            break-after: auto !important;
            page-break-after: auto !important;
          }
          table { width: 100% !important; border-collapse: collapse !important; }
          th, td {
            border: 1px solid #000 !important;
            padding: 4px 6px !important;
            font-size: 8.5pt !important;
            color: #000 !important;
          }
          th { background: #e2e8f0 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      {/* Üst Kontrol Paneli */}
      <div
        className="no-print"
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '14px',
          padding: '1.1rem 1.3rem',
          boxShadow: '0 4px 12px rgba(15,23,42,0.05)',
          marginBottom: '1rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.8rem', marginBottom: '0.9rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800 }}>
              Aday Sınavı Yönetimi (Geçici / Bağımsız)
            </h2>
            <div style={{ fontSize: '0.84rem', color: '#64748b', marginTop: '0.2rem' }}>
              Toplam kayıt: <strong>{records.length}</strong> · Seçili seans salonu: <strong>{sessionRooms.length}</strong>
              {statusMsg ? ` · ${statusMsg}` : loading ? ' · Yükleniyor...' : ''}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" onClick={() => setActiveTab('upload')} style={tabBtnStyle('upload')}>
              <FaUpload /> Excel Yükle
            </button>
            <button type="button" onClick={() => setActiveTab('attendance')} style={tabBtnStyle('attendance')}>
              <FaClipboardList /> Salon Yoklama
            </button>
            <button type="button" onClick={() => setActiveTab('door')} style={tabBtnStyle('door')}>
              <FaDoorOpen /> Kapı Listesi (TC&apos;siz)
            </button>
            <button type="button" onClick={() => setActiveTab('invigilators')} style={tabBtnStyle('invigilators')}>
              <FaUserCheck /> Gözetmen &amp; İmza/Ücret
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                padding: '0.55rem 1rem',
                borderRadius: '8px',
                border: 'none',
                background: '#0f172a',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.88rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.45rem'
              }}
            >
              <FaPrint /> Form Yazdır
            </button>
          </div>
        </div>

        {/* Filtre Çubuğu */}
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', paddingTop: '0.75rem', borderTop: '1px solid #f1f5f9' }}>
          <label style={{ fontSize: '0.84rem', fontWeight: 600 }}>
            Gün:{' '}
            <select value={filterDate} onChange={(e) => { setFilterDate(e.target.value); setFilterRoom('ALL'); }} style={selectStyle}>
              <option value="2027-01-09">09.01.2027</option>
              <option value="2027-01-10">10.01.2027</option>
            </select>
          </label>

          <label style={{ fontSize: '0.84rem', fontWeight: 600 }}>
            Seans:{' '}
            <select value={filterSession} onChange={(e) => { setFilterSession(e.target.value); setFilterRoom('ALL'); }} style={selectStyle}>
              <option value="1">1. Seans (09:00)</option>
              <option value="2">2. Seans (12:00)</option>
              <option value="3">3. Seans (15:00)</option>
            </select>
          </label>

          {(activeTab === 'attendance' || activeTab === 'door') && (
            <>
              <label style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                Sınıf:{' '}
                <select value={filterGrade} onChange={(e) => setFilterGrade(e.target.value)} style={selectStyle}>
                  <option value="ALL">Tümü</option>
                  {gradesInSession.map((g) => (
                    <option key={g} value={g}>{g}. Sınıf</option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                Salon:{' '}
                <select value={filterRoom} onChange={(e) => setFilterRoom(e.target.value)} style={selectStyle}>
                  <option value="ALL">Tüm Salonlar (Ayrı Form)</option>
                  {sessionRooms.map((rm) => (
                    <option key={rm.room_key} value={rm.room_key}>{rm.room_label} ({rm.count})</option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: '0.84rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem', marginLeft: 'auto' }}>
                <input
                  type="checkbox"
                  checked={pageBreakPerRoom}
                  onChange={(e) => setPageBreakPerRoom(e.target.checked)}
                />
                Yazdırmada her salon ayrı sayfa
              </label>
            </>
          )}
        </div>
      </div>

      {/* EXCEL YÜKLEME */}
      {activeTab === 'upload' && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.5rem' }}>
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaFileExcel style={{ color: '#16a34a' }} /> Excel Dosyasını Ayrı Tabloya Yükle
          </h3>
          <p style={{ color: '#64748b', fontSize: '0.9rem' }}>
            Yüklenen dosya mevcut <code>students</code> ve <code>exams</code> tablolarına dokunmadan <code>candidate_exam_records</code> tablosuna aktarılır.
          </p>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem', fontWeight: 600, fontSize: '0.9rem' }}>
            <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
            Mevcut aday sınavı kayıtlarını temizleyip yeniden yükle
          </label>
          <input type="file" accept=".xlsx,.xls" onChange={handleExcelUpload} />
        </div>
      )}

      {/* YAZDIRILABİLİR ALAN: SALON BAZLI YOKLAMA / KAPI / GÖZETMEN */}
      <div className="cand-print-area">
        {(activeTab === 'attendance' || activeTab === 'door') && (
          roomGroups.length === 0 ? (
            <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '2.5rem', textAlign: 'center', color: '#64748b' }}>
              Seçilen gün ve seansta görüntülenecek salon kaydı bulunamadı.
            </div>
          ) : (
            roomGroups.map((room, rIdx) => {
              const isDoor = activeTab === 'door';
              const invText =
                room.invigilators.length > 0
                  ? room.invigilators.map((i) => `${i.invigilator_name} (${i.role_type})`).join(' · ')
                  : 'Atanmadı';

              return (
                <div
                  key={room.room_key}
                  className={`room-sheet ${pageBreakPerRoom && rIdx < roomGroups.length - 1 ? 'page-break' : ''}`}
                  style={{
                    background: '#ffffff',
                    border: '2px solid #0f172a',
                    borderRadius: '10px',
                    padding: '1rem 1.15rem',
                    marginBottom: '1.25rem'
                  }}
                >
                  {/* Resmi Form Başlığı */}
                  <div style={{ borderBottom: '2px solid #0f172a', paddingBottom: '0.55rem', marginBottom: '0.7rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <div style={{ fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.06em', color: '#475569', textTransform: 'uppercase' }}>
                        {isDoor ? 'Sınav Salon Kapı Listesi (TC Kimlik No Hariç)' : 'Sınıf / Salon Aday Yoklama Formu'}
                      </div>
                      <h3 style={{ margin: '0.15rem 0 0 0', fontSize: '1.2rem', fontWeight: 800 }}>
                        {room.room_label.toUpperCase()} — {formatDateTr(filterDate)} · {filterSession}. Seans
                      </h3>
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', fontSize: '0.8rem', fontWeight: 700 }}>
                      <span style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', padding: '0.25rem 0.6rem', borderRadius: '6px' }}>
                        Sınıf: {room.grades.length > 0 ? room.grades.map((g) => `${g}.`).join(', ') : '-'}
                      </span>
                      <span style={{ background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1', padding: '0.25rem 0.6rem', borderRadius: '6px' }}>
                        Aday: {room.students.length}
                      </span>
                      {!isDoor && (
                        <>
                          <span style={{ background: '#dcfce7', color: '#166534', padding: '0.25rem 0.6rem', borderRadius: '6px' }}>
                            Gelen: {room.presentCount}
                          </span>
                          <span style={{ background: '#fee2e2', color: '#991b1b', padding: '0.25rem 0.6rem', borderRadius: '6px' }}>
                            Gelmeyen: {room.absentCount}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Alt Bilgi Bandı */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', fontSize: '0.83rem', color: '#334155', marginBottom: '0.65rem' }}>
                    <span><strong>Saat:</strong> {room.time_range || '-'}</span>
                    <span><strong>Gözetmen:</strong> {invText}</span>
                    <span><strong>Sıralama:</strong> Soyad (A–Z)</span>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                    <thead>
                      <tr style={{ background: '#f1f5f9' }}>
                        <th style={{ border: '1px solid #0f172a', padding: '6px', width: '52px', textAlign: 'center' }}>Sıra</th>
                        {!isDoor && (
                          <th style={{ border: '1px solid #0f172a', padding: '6px', width: '130px' }}>TC Kimlik No</th>
                        )}
                        <th style={{ border: '1px solid #0f172a', padding: '6px', textAlign: 'left' }}>Aday Adı Soyadı</th>
                        <th style={{ border: '1px solid #0f172a', padding: '6px', width: '80px', textAlign: 'center' }}>Sınıf</th>
                        <th style={{ border: '1px solid #0f172a', padding: '6px', width: '85px', textAlign: 'center' }}>Sıra No</th>
                        {!isDoor && (
                          <th style={{ border: '1px solid #0f172a', padding: '6px', width: '120px', textAlign: 'center' }}>Yoklama</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {room.students.map((r, i) => (
                        <tr key={r.id} style={{ background: i % 2 === 1 ? '#f8fafc' : '#ffffff' }}>
                          <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: 700 }}>{i + 1}</td>
                          {!isDoor && (
                            <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', fontVariantNumeric: 'tabular-nums' }}>{r.tc_no}</td>
                          )}
                          <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', fontWeight: 600 }}>{r.full_name}</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center' }}>{r.grade}</td>
                          <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: 700 }}>{r.seat_no}</td>
                          {!isDoor && (
                            <td style={{ border: '1px solid #cbd5e1', padding: '4px 6px', textAlign: 'center' }}>
                              <select
                                value={r.attendance_status}
                                onChange={(e) => handleAttendanceChange(r.id, e.target.value)}
                                style={{ padding: '2px 6px', borderRadius: '5px', border: '1px solid #94a3b8', fontSize: '0.82rem' }}
                              >
                                <option value="Girilmedi">Girilmedi</option>
                                <option value="Geldi">Geldi</option>
                                <option value="Gelmedi">Gelmedi</option>
                              </select>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Form Altı İmza / Teslim */}
                  <div style={{ marginTop: '0.9rem', display: 'flex', justifyContent: 'space-between', gap: '1.5rem', fontSize: '0.82rem', fontWeight: 700 }}>
                    <div style={{ borderTop: '1px solid #0f172a', paddingTop: '0.3rem', flex: 1, textAlign: 'center' }}>
                      Salon Başkanı / Gözetmen İmza
                    </div>
                    {!isDoor && (
                      <div style={{ borderTop: '1px solid #0f172a', paddingTop: '0.3rem', flex: 1, textAlign: 'center' }}>
                        Optik Teslim Alan İmza
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )
        )}

        {activeTab === 'invigilators' && (
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '1.35rem', display: 'grid', gap: '1.5rem' }}>
            <form
              className="no-print"
              onSubmit={handleAddInvigilator}
              style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', padding: '0.9rem', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '10px' }}
            >
              <select value={invRoomKey} onChange={(e) => setInvRoomKey(e.target.value)} required style={selectStyle}>
                <option value="">Salon seçin ({formatDateTr(filterDate)} · {filterSession}. Seans)...</option>
                {sessionRooms.map((rm) => (
                  <option key={rm.room_key} value={rm.room_key}>{rm.room_label} ({rm.count} aday)</option>
                ))}
              </select>
              <input
                placeholder="Gözetmen Adı Soyadı"
                value={invName}
                onChange={(e) => setInvName(e.target.value)}
                required
                style={{ ...selectStyle, minWidth: '220px' }}
              />
              <select value={invRole} onChange={(e) => setInvRole(e.target.value)} style={selectStyle}>
                <option value="Gözetmen">Gözetmen</option>
                <option value="Salon Başkanı">Salon Başkanı</option>
              </select>
              <button
                type="submit"
                style={{ padding: '0.48rem 0.95rem', borderRadius: '8px', border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <FaPlus /> Ekle
              </button>
            </form>

            <div>
              <h3 style={{ margin: '0 0 0.6rem 0' }}>
                Seans / Salon Gözetmen &amp; İmza Listesi ({formatDateTr(filterDate)} — {filterSession}. Seans)
              </h3>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9' }}>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'left' }}>Salon</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'left' }}>Gözetmen</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'center' }}>Görev</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'center' }}>İmza</th>
                    <th className="no-print" style={{ border: '1px solid #cbd5e1', padding: '7px', width: '70px', textAlign: 'center' }}>Sil</th>
                  </tr>
                </thead>
                <tbody>
                  {currentSlotInvigilators.map((inv) => (
                    <tr key={inv.id}>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', fontWeight: 700 }}>{inv.room_label}</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px' }}>{inv.invigilator_name}</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>{inv.role_type}</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>
                        <button
                          type="button"
                          className="no-print"
                          onClick={() => handleToggleSign(inv)}
                          style={{ padding: '0.25rem 0.6rem', borderRadius: '6px', border: '1px solid #94a3b8', background: inv.signed_at ? '#dcfce7' : '#fff', fontWeight: 600, cursor: 'pointer', marginRight: '0.4rem' }}
                        >
                          {inv.signed_at ? <><FaCheckCircle /> İmzalı</> : 'Onayla'}
                        </button>
                        <span>{inv.signed_at ? new Date(inv.signed_at).toLocaleTimeString('tr-TR') : '____________'}</span>
                      </td>
                      <td className="no-print" style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>
                        <button type="button" onClick={() => handleDeleteInvigilator(inv.id)} style={{ border: 'none', background: '#fef2f2', color: '#dc2626', padding: '0.3rem 0.5rem', borderRadius: '6px', cursor: 'pointer' }}>
                          <FaTrash />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {currentSlotInvigilators.length === 0 && (
                    <tr>
                      <td colSpan="5" style={{ border: '1px solid #cbd5e1', padding: '1rem', textAlign: 'center', color: '#64748b' }}>
                        Bu seans için henüz gözetmen eklenmemiş.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.6rem' }}>
                <h3 style={{ margin: 0 }}>Gözetmen Seans &amp; Ücret Hesabı (Tüm Seanslar)</h3>
                <label className="no-print" style={{ fontSize: '0.86rem', fontWeight: 600 }}>
                  Seans Başı Ücret (TL):{' '}
                  <input type="number" value={sessionFee} onChange={(e) => setSessionFee(Number(e.target.value))} style={{ ...selectStyle, width: '105px' }} />
                </label>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: '#e2e8f0' }}>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'left' }}>Gözetmen</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'center' }}>Toplam Seans (Max 6)</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'center' }}>İmzalı Seans</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '7px', textAlign: 'right' }}>Tahmini Tutar</th>
                  </tr>
                </thead>
                <tbody>
                  {payrollSummary.map((p) => (
                    <tr key={p.name}>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', fontWeight: 600 }}>{p.name}</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>{p.sessions}</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>{p.signed}</td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right', fontWeight: 700 }}>{p.totalFee.toLocaleString('tr-TR')} TL</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default CandidateExamManager;
