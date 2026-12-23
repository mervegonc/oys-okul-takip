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
  FaTable,
  FaTrash,
  FaCheckCircle
} from 'react-icons/fa';

const DATES = [
  { iso: '2027-01-09', label: '9 Ocak 2027' },
  { iso: '2027-01-10', label: '10 Ocak 2027' }
];
const SESSIONS = [1, 2, 3];
const SESSION_TIMES = { 1: '09:00', 2: '12:00', 3: '15:00' };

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

const trSort = (a, b) =>
  String(a || '').localeCompare(String(b || ''), 'tr', { numeric: true, sensitivity: 'base' });

const formatDateTr = (isoDate) => {
  if (!isoDate) return '-';
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
};

const CandidateExamManager = () => {
  // 'attendance' | 'door' | 'invigilators' | 'optics' | 'upload'
  const [activeTab, setActiveTab] = useState('invigilators');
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

  // Gözetmen matrisi seçili hücre
  const [selectedSlot, setSelectedSlot] = useState({
    date: '2027-01-09',
    sessionNo: 1,
    roomKey: ''
  });
  const [invNameInput, setInvNameInput] = useState('');
  const [invRoleInput, setInvRoleInput] = useState('Gözetmen');

  // Yoklama başlık override
  const [customTitles, setCustomTitles] = useState({});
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
            attendance_status: 'ELLE',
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

  // Tarih + Seans + Salon özet haritası
  const slotRoomsMap = useMemo(() => {
    const map = new Map();
    records.forEach((r) => {
      const key = `${r.session_date}__${r.session_no}__${r.room_key}`;
      if (!map.has(key)) {
        map.set(key, {
          session_date: r.session_date,
          session_no: Number(r.session_no),
          room_key: r.room_key,
          room_label: r.room_raw,
          time_range: r.time_range || SESSION_TIMES[r.session_no] || '',
          grades: new Set(),
          count: 0
        });
      }
      const item = map.get(key);
      item.count += 1;
      if (r.grade) item.grades.add(String(r.grade).trim());
    });
    return map;
  }, [records]);

  // Tüm gün/seanslarda ortak salon satır listesi (1. salon her satırda aynı hizada)
  const masterRooms = useMemo(() => {
    const map = new Map();
    slotRoomsMap.forEach((val) => {
      if (!map.has(val.room_key)) {
        map.set(val.room_key, { room_key: val.room_key, room_label: val.room_label });
      }
    });
    invigilators.forEach((inv) => {
      if (!map.has(inv.room_key)) {
        map.set(inv.room_key, { room_key: inv.room_key, room_label: inv.room_label || inv.room_key });
      }
    });
    return Array.from(map.values()).sort((a, b) => trSort(a.room_key, b.room_key));
  }, [slotRoomsMap, invigilators]);

  const getRoomSlotInfo = (isoDate, sessionNo, roomKey) => {
    const base = slotRoomsMap.get(`${isoDate}__${sessionNo}__${roomKey}`);
    const slotInv = invigilators.filter(
      (inv) =>
        inv.session_date === isoDate &&
        Number(inv.session_no) === Number(sessionNo) &&
        inv.room_key === roomKey
    );
    if (!base && slotInv.length === 0) return null;
    return {
      session_date: isoDate,
      session_no: Number(sessionNo),
      room_key: roomKey,
      room_label: base?.room_label || slotInv[0]?.room_label || roomKey,
      time_range: base?.time_range || SESSION_TIMES[sessionNo] || '',
      gradesArr: base ? Array.from(base.grades).sort(trSort) : [],
      count: base?.count || 0,
      invigilators: slotInv
    };
  };

  const getRoomsForSlot = (isoDate, sessionNo) => {
    return Array.from(slotRoomsMap.values())
      .filter((x) => x.session_date === isoDate && Number(x.session_no) === Number(sessionNo))
      .sort((a, b) => trSort(a.room_key, b.room_key))
      .map((x) => ({
        ...x,
        gradesArr: Array.from(x.grades).sort(trSort),
        invigilators: invigilators.filter(
          (inv) =>
            inv.session_date === isoDate &&
            Number(inv.session_no) === Number(sessionNo) &&
            inv.room_key === x.room_key
        )
      }));
  };

  const sessionRooms = useMemo(
    () => getRoomsForSlot(filterDate, Number(filterSession)),
    [slotRoomsMap, invigilators, filterDate, filterSession]
  );

  const gradesInSession = useMemo(() => {
    const set = new Set();
    sessionRooms.forEach((rm) => rm.gradesArr.forEach((g) => set.add(g)));
    return Array.from(set).sort(trSort);
  }, [sessionRooms]);

  // Salon bazlı gruplanmış, SIRA NO'ya göre sıralı ve tekrarlı sıra no engelli listeler
  const roomGroups = useMemo(() => {
    const groups = new Map();
    records
      .filter((r) => {
        if (r.session_date !== filterDate) return false;
        if (String(r.session_no) !== String(filterSession)) return false;
        if (filterGrade !== 'ALL' && String(r.grade) !== String(filterGrade)) return false;
        if (filterRoom !== 'ALL' && r.room_key !== filterRoom) return false;
        return true;
      })
      .forEach((r) => {
        if (!groups.has(r.room_key)) {
          groups.set(r.room_key, {
            room_key: r.room_key,
            room_label: r.room_raw,
            time_range: r.time_range || SESSION_TIMES[r.session_no] || '',
            students: []
          });
        }
        groups.get(r.room_key).students.push(r);
      });

    return Array.from(groups.values())
      .sort((a, b) => trSort(a.room_key, b.room_key))
      .map((g) => {
        const sorted = [...g.students].sort((a, b) => {
          const nA = parseInt(String(a.seat_no || '').replace(/\D/g, ''), 10);
          const nB = parseInt(String(b.seat_no || '').replace(/\D/g, ''), 10);
          if (!Number.isNaN(nA) && !Number.isNaN(nB) && nA !== nB) return nA - nB;
          const s = trSort(a.seat_no, b.seat_no);
          return s !== 0 ? s : trSort(a.surname, b.surname);
        });

        const seenSeats = new Set();
        const duplicateSeats = new Set();
        const uniqueStudents = sorted
          .map((st, idx) => {
            const rawSeat = String(st.seat_no || '').trim();
            const seatKey = rawSeat || `__auto_${idx + 1}`;
            if (seenSeats.has(seatKey)) {
              duplicateSeats.add(rawSeat);
              return null;
            }
            seenSeats.add(seatKey);
            return { ...st, displaySeatNo: rawSeat || String(idx + 1) };
          })
          .filter(Boolean);

        const gradeCounts = {};
        uniqueStudents.forEach((s) => {
          const gk = s.grade ? `${s.grade}. Sınıf` : 'Diğer';
          gradeCounts[gk] = (gradeCounts[gk] || 0) + 1;
        });

        const slotInv = invigilators.filter(
          (i) =>
            i.session_date === filterDate &&
            Number(i.session_no) === Number(filterSession) &&
            i.room_key === g.room_key
        );

        return {
          ...g,
          students: uniqueStudents,
          duplicateSeats: Array.from(duplicateSeats),
          gradeCounts,
          invigilators: slotInv
        };
      });
  }, [records, filterDate, filterSession, filterGrade, filterRoom, invigilators]);

  const handleSelectSlot = (isoDate, sessionNo, roomKey) => {
    setSelectedSlot({ date: isoDate, sessionNo, roomKey });
    setInvNameInput('');
  };

  const handleAssignInvigilator = async (e) => {
    e.preventDefault();
    if (!selectedSlot.roomKey || !invNameInput.trim()) return;
    const roomObj = slotRoomsMap.get(
      `${selectedSlot.date}__${selectedSlot.sessionNo}__${selectedSlot.roomKey}`
    );
    const { error } = await supabase.from('candidate_room_invigilators').insert([
      {
        session_date: selectedSlot.date,
        session_no: Number(selectedSlot.sessionNo),
        room_key: selectedSlot.roomKey,
        room_label: roomObj?.room_label || selectedSlot.roomKey,
        invigilator_name: invNameInput.trim(),
        role_type: invRoleInput
      }
    ]);
    if (error) {
      setStatusMsg(`Gözetmen eklenemedi: ${error.message}`);
      return;
    }
    setInvNameInput('');
    setStatusMsg('Gözetmen atandı.');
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
      if (!map.has(key)) map.set(key, { name: key, sessions: 0, signed: 0 });
      const item = map.get(key);
      item.sessions += 1;
      if (inv.signed_at) item.signed += 1;
    });
    return Array.from(map.values())
      .map((x) => ({ ...x, totalFee: x.sessions * Number(sessionFee || 0) }))
      .sort((a, b) => trSort(a.name, b.name));
  }, [invigilators, sessionFee]);

  const tabBtnStyle = (key) => ({
    padding: '0.52rem 0.9rem',
    borderRadius: '8px',
    border: activeTab === key ? '1px solid #0f172a' : '1px solid #cbd5e1',
    background: activeTab === key ? '#0f172a' : '#ffffff',
    color: activeTab === key ? '#ffffff' : '#334155',
    fontWeight: 700,
    fontSize: '0.85rem',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem'
  });

  const selectStyle = {
    padding: '0.42rem 0.68rem',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    fontWeight: 600,
    fontSize: '0.85rem',
    color: '#0f172a'
  };

  const isMatrixTab = activeTab === 'invigilators';

  return (
    <div style={{ padding: '1.2rem', maxWidth: '1460px', margin: '0 auto', fontFamily: 'Inter, Segoe UI, sans-serif', color: '#0f172a' }}>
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
            overflow: visible !important;
          }
          .matrix-scroll { overflow: visible !important; }
          @page {
            size: ${isMatrixTab ? 'A4 landscape' : 'A4 portrait'};
            margin: 6mm;
          }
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
          .matrix-table { table-layout: fixed !important; }
          .matrix-table th, .matrix-table td {
            border: 1px solid #000 !important;
            padding: 3px 4px !important;
            font-size: 6.8pt !important;
            color: #000 !important;
            word-break: break-word !important;
          }
          th { background: #e5e7eb !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      {/* Üst Kontrol Kartı */}
      <div
        className="no-print"
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
          padding: '1rem 1.25rem',
          marginBottom: '1rem',
          boxShadow: '0 2px 8px rgba(15,23,42,0.04)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.8rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 800 }}>
              Aday Sınavı Yönetimi (9–10 Ocak 2027)
            </h2>
            <div style={{ fontSize: '0.83rem', color: '#64748b', marginTop: '0.2rem' }}>
              Kayıt: <strong>{records.length}</strong> · Salon: <strong>{masterRooms.length}</strong> · Atanan gözetmen: <strong>{invigilators.length}</strong>
              {statusMsg ? ` · ${statusMsg}` : loading ? ' · Yükleniyor...' : ''}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setActiveTab('upload')} style={tabBtnStyle('upload')}><FaUpload /> Excel Yükle</button>
            <button type="button" onClick={() => setActiveTab('invigilators')} style={tabBtnStyle('invigilators')}><FaUserCheck /> Gözetmen Matrisi</button>
            <button type="button" onClick={() => setActiveTab('attendance')} style={tabBtnStyle('attendance')}><FaClipboardList /> Salon Yoklama</button>
            <button type="button" onClick={() => setActiveTab('door')} style={tabBtnStyle('door')}><FaDoorOpen /> Kapı Listesi</button>
            <button type="button" onClick={() => setActiveTab('optics')} style={tabBtnStyle('optics')}><FaTable /> Optik Toplama</button>
            <button
              type="button"
              onClick={() => window.print()}
              style={{ padding: '0.52rem 0.95rem', borderRadius: '8px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <FaPrint /> Yazdır
            </button>
          </div>
        </div>

        {(activeTab === 'attendance' || activeTab === 'door' || activeTab === 'optics') && (
          <div style={{ display: 'flex', gap: '0.7rem', flexWrap: 'wrap', alignItems: 'center', paddingTop: '0.7rem', borderTop: '1px solid #f1f5f9' }}>
            <label style={{ fontSize: '0.83rem', fontWeight: 700 }}>
              Gün:{' '}
              <select value={filterDate} onChange={(e) => { setFilterDate(e.target.value); setFilterRoom('ALL'); }} style={selectStyle}>
                {DATES.map((d) => <option key={d.iso} value={d.iso}>{d.label}</option>)}
              </select>
            </label>
            {activeTab !== 'optics' && (
              <>
                <label style={{ fontSize: '0.83rem', fontWeight: 700 }}>
                  Seans:{' '}
                  <select value={filterSession} onChange={(e) => { setFilterSession(e.target.value); setFilterRoom('ALL'); }} style={selectStyle}>
                    {SESSIONS.map((s) => <option key={s} value={s}>{s}. Seans ({SESSION_TIMES[s]})</option>)}
                  </select>
                </label>
                <label style={{ fontSize: '0.83rem', fontWeight: 700 }}>
                  Sınıf:{' '}
                  <select value={filterGrade} onChange={(e) => setFilterGrade(e.target.value)} style={selectStyle}>
                    <option value="ALL">Tümü</option>
                    {gradesInSession.map((g) => <option key={g} value={g}>{g}. Sınıf</option>)}
                  </select>
                </label>
                <label style={{ fontSize: '0.83rem', fontWeight: 700 }}>
                  Salon:{' '}
                  <select value={filterRoom} onChange={(e) => setFilterRoom(e.target.value)} style={selectStyle}>
                    <option value="ALL">Tüm Salonlar (Ayrı Form)</option>
                    {sessionRooms.map((rm) => <option key={rm.room_key} value={rm.room_key}>{rm.room_label} ({rm.count})</option>)}
                  </select>
                </label>
                <label style={{ fontSize: '0.83rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem', marginLeft: 'auto' }}>
                  <input type="checkbox" checked={pageBreakPerRoom} onChange={(e) => setPageBreakPerRoom(e.target.checked)} />
                  Her salon ayrı sayfa
                </label>
              </>
            )}
          </div>
        )}
      </div>

      {/* EXCEL YÜKLEME */}
      {activeTab === 'upload' && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '1.4rem' }}>
          <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FaFileExcel style={{ color: '#16a34a' }} /> Aday Sınavı Excel Yükle
          </h3>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.9rem', fontWeight: 600, fontSize: '0.9rem' }}>
            <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
            Mevcut aday sınavı kayıtlarını temizleyip yeniden yükle
          </label>
          <input type="file" accept=".xlsx,.xls" onChange={handleExcelUpload} />
        </div>
      )}

      {/* YAZDIRILABİLİR ALAN */}
      <div className="cand-print-area">
        {/* GÖZETMEN MATRİSİ: Satır = Salon (hizalı), Sütun = 9 Ocak (1-2-3) & 10 Ocak (1-2-3) */}
        {activeTab === 'invigilators' && (
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '1.15rem', display: 'grid', gap: '1.15rem' }}>
            <div className="matrix-scroll" style={{ overflowX: 'auto' }}>
              <table className="matrix-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ border: '1px solid #0f172a', padding: '7px', background: '#e2e8f0', width: '125px', textAlign: 'left' }}>
                      SALON
                    </th>
                    {DATES.map((d) => (
                      <th
                        key={d.iso}
                        colSpan={3}
                        style={{
                          border: '1px solid #0f172a',
                          padding: '7px',
                          background: d.iso === '2027-01-09' ? '#dbeafe' : '#fef3c7',
                          textAlign: 'center',
                          fontWeight: 800
                        }}
                      >
                        {d.label}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {DATES.flatMap((d) =>
                      SESSIONS.map((s) => (
                        <th
                          key={`${d.iso}-${s}`}
                          style={{ border: '1px solid #334155', padding: '5px', background: '#f8fafc', textAlign: 'center' }}
                        >
                          {s}. Seans ({SESSION_TIMES[s]})
                        </th>
                      ))
                    )}
                  </tr>
                </thead>
                <tbody>
                  {masterRooms.map((room) => (
                    <tr key={room.room_key}>
                      <td style={{ border: '1px solid #94a3b8', padding: '6px 8px', fontWeight: 800, background: '#f8fafc' }}>
                        {room.room_label}
                      </td>
                      {DATES.flatMap((d) =>
                        SESSIONS.map((s) => {
                          const info = getRoomSlotInfo(d.iso, s, room.room_key);
                          if (!info) {
                            return (
                              <td
                                key={`${room.room_key}-${d.iso}-${s}`}
                                style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center', color: '#94a3b8', background: '#fafafa' }}
                              >
                                —
                              </td>
                            );
                          }
                          const isSelected =
                            selectedSlot.date === d.iso &&
                            Number(selectedSlot.sessionNo) === s &&
                            selectedSlot.roomKey === room.room_key;
                          const hasInv = info.invigilators.length > 0;
                          return (
                            <td
                              key={`${room.room_key}-${d.iso}-${s}`}
                              onClick={() => handleSelectSlot(d.iso, s, room.room_key)}
                              style={{
                                border: isSelected ? '2px solid #2563eb' : '1px solid #cbd5e1',
                                padding: '5px 6px',
                                background: isSelected ? '#eff6ff' : hasInv ? '#f0fdf4' : '#ffffff',
                                cursor: 'pointer',
                                verticalAlign: 'top'
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.73rem', fontWeight: 700, color: '#334155' }}>
                                <span>{info.gradesArr.length > 0 ? `${info.gradesArr.join(', ')}. Snf` : '-'}</span>
                                <span>{info.count} aday</span>
                              </div>
                              <div style={{ marginTop: '2px', fontSize: '0.76rem', fontWeight: 700, color: hasInv ? '#166534' : '#dc2626' }}>
                                {hasInv
                                  ? info.invigilators.map((i) => `${i.invigilator_name} (${i.role_type})`).join(', ')
                                  : 'Atanmadı'}
                              </div>
                            </td>
                          );
                        })
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Seçili Salona Gözetmen Atama Formu */}
            <form
              className="no-print"
              onSubmit={handleAssignInvigilator}
              style={{
                display: 'flex',
                gap: '0.6rem',
                flexWrap: 'wrap',
                alignItems: 'center',
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
                borderRadius: '10px',
                padding: '0.85rem 1rem'
              }}
            >
              <span style={{ fontWeight: 800, fontSize: '0.88rem' }}>
                Seçili Salon:{' '}
                {selectedSlot.roomKey
                  ? `${formatDateTr(selectedSlot.date)} · ${selectedSlot.sessionNo}. Seans · ${selectedSlot.roomKey}`
                  : 'Yukarıdaki matristen bir salon hücresine tıklayın'}
              </span>
              <input
                type="text"
                placeholder="Gözetmen Adı Soyadı"
                value={invNameInput}
                onChange={(e) => setInvNameInput(e.target.value)}
                disabled={!selectedSlot.roomKey}
                required
                style={{ ...selectStyle, minWidth: '220px' }}
              />
              <select value={invRoleInput} onChange={(e) => setInvRoleInput(e.target.value)} style={selectStyle}>
                <option value="Gözetmen">Gözetmen</option>
                <option value="Salon Başkanı">Salon Başkanı</option>
              </select>
              <button
                type="submit"
                disabled={!selectedSlot.roomKey}
                style={{ padding: '0.45rem 1rem', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
              >
                Kaydet
              </button>
            </form>

            {/* İmza & Ücret Özeti */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <h3 style={{ margin: 0, fontSize: '1rem' }}>Gözetmen İmza &amp; Ücret Özeti</h3>
                <label className="no-print" style={{ fontSize: '0.85rem', fontWeight: 700 }}>
                  Seans Ücreti (TL):{' '}
                  <input type="number" value={sessionFee} onChange={(e) => setSessionFee(Number(e.target.value))} style={{ ...selectStyle, width: '100px' }} />
                </label>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9' }}>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'left' }}>Gözetmen</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Toplam Seans</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>İmza</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right' }}>Tahmini Tutar</th>
                    <th className="no-print" style={{ border: '1px solid #cbd5e1', padding: '6px', width: '70px', textAlign: 'center' }}>Sil</th>
                  </tr>
                </thead>
                <tbody>
                  {payrollSummary.map((p) => {
                    const matchingRows = invigilators.filter((i) => i.invigilator_name.trim() === p.name);
                    return (
                      <tr key={p.name}>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px', fontWeight: 700 }}>{p.name}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>{p.sessions}</td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>
                          {matchingRows.map((inv) => (
                            <button
                              key={inv.id}
                              type="button"
                              onClick={() => handleToggleSign(inv)}
                              style={{ margin: '0 2px', padding: '2px 6px', borderRadius: '5px', border: '1px solid #94a3b8', background: inv.signed_at ? '#dcfce7' : '#fff', fontSize: '0.75rem', cursor: 'pointer' }}
                              title={`${formatDateTr(inv.session_date)} ${inv.session_no}.S ${inv.room_label}`}
                            >
                              {inv.signed_at ? <FaCheckCircle /> : `${inv.room_label}`}
                            </button>
                          ))}
                        </td>
                        <td style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'right', fontWeight: 700 }}>
                          {p.totalFee.toLocaleString('tr-TR')} TL
                        </td>
                        <td className="no-print" style={{ border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>
                          {matchingRows[0] && (
                            <button
                              type="button"
                              onClick={() => handleDeleteInvigilator(matchingRows[0].id)}
                              style={{ border: 'none', background: '#fef2f2', color: '#dc2626', padding: '4px 7px', borderRadius: '5px', cursor: 'pointer' }}
                            >
                              <FaTrash />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 1. SALON YOKLAMA FORMU */}
        {activeTab === 'attendance' &&
          roomGroups.map((room, rIdx) => {
            const invText =
              room.invigilators.length > 0
                ? room.invigilators.map((i) => i.invigilator_name).join(', ')
                : '................................';
            const titleKey = `${filterDate}__${filterSession}__${room.room_key}`;
            const defaultTitle = `${formatDateTr(filterDate)} · ${filterSession}. SEANS - ${room.room_label.toUpperCase()} YOKLAMA LİSTESİ`;
            const titleVal = customTitles[titleKey] ?? defaultTitle;

            return (
              <div
                key={room.room_key}
                className={`room-sheet ${pageBreakPerRoom && rIdx < roomGroups.length - 1 ? 'page-break' : ''}`}
                style={{ background: '#fff', border: '1px solid #cbd5e1', padding: '0.85rem', marginBottom: '1.25rem', borderRadius: '6px' }}
              >
                <div style={{ border: '2px solid #000', padding: '0.5rem', textAlign: 'center', marginBottom: '0.55rem', background: '#fafafa' }}>
                  <input
                    type="text"
                    value={titleVal}
                    onChange={(e) => setCustomTitles((prev) => ({ ...prev, [titleKey]: e.target.value }))}
                    style={{ width: '100%', border: 'none', background: 'transparent', textAlign: 'center', fontWeight: 800, fontSize: '11pt', textTransform: 'uppercase', outline: 'none' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-around', fontSize: '9pt', fontWeight: 700, borderTop: '1px solid #000', paddingTop: '0.25rem', marginTop: '0.25rem' }}>
                    <span>TARİH: {filterDate} ({filterSession}. Seans · {room.time_range})</span>
                    <span>{room.room_label.toUpperCase()}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9pt', fontWeight: 700, marginBottom: '0.45rem' }}>
                  <span>GÖZETMEN ADI SOYADI: {invText}</span>
                  <span>SALON KAPASİTESİ: {room.students.length} ADAY</span>
                </div>

                {room.duplicateSeats.length > 0 && (
                  <div className="no-print" style={{ background: '#fef2f2', color: '#991b1b', fontSize: '0.8rem', padding: '4px 8px', borderRadius: '5px', marginBottom: '0.4rem' }}>
                    Tekrarlayan sıra no ayıklandı: {room.duplicateSeats.join(', ')}
                  </div>
                )}

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '8.8pt' }}>
                  <thead>
                    <tr style={{ background: '#eee' }}>
                      <th style={{ border: '1px solid #000', padding: '5px', width: '58px', textAlign: 'center' }}>SIRA</th>
                      <th style={{ border: '1px solid #000', padding: '5px', width: '125px', textAlign: 'center' }}>TC KİMLİK NO</th>
                      <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>ADAY ADI SOYADI</th>
                      <th style={{ border: '1px solid #000', padding: '5px', width: '85px', textAlign: 'center' }}>SINIF</th>
                      <th style={{ border: '1px solid #000', padding: '5px', width: '115px', textAlign: 'center' }}>YOKLAMA +/-</th>
                    </tr>
                  </thead>
                  <tbody>
                    {room.students.map((st) => (
                      <tr key={st.id}>
                        <td style={{ border: '1px solid #000', padding: '4px 6px', textAlign: 'center', fontWeight: 700 }}>{st.displaySeatNo}</td>
                        <td style={{ border: '1px solid #000', padding: '4px 6px', textAlign: 'center', fontFamily: 'monospace' }}>{st.tc_no || '-'}</td>
                        <td style={{ border: '1px solid #000', padding: '4px 6px', fontWeight: 600 }}>{st.full_name}</td>
                        <td style={{ border: '1px solid #000', padding: '4px 6px', textAlign: 'center' }}>{st.grade || '-'}</td>
                        <td style={{ border: '1px solid #000', padding: '4px 6px', textAlign: 'center', color: '#334155' }}>[ &nbsp; &nbsp; &nbsp; ]</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.5rem', fontSize: '8pt', fontWeight: 700 }}>
                  {Object.entries(room.gradeCounts).map(([gLabel, cnt]) => (
                    <span key={gLabel} style={{ border: '1px solid #475569', padding: '2px 8px', borderRadius: '4px', background: '#f8fafc' }}>
                      {gLabel} = {cnt}
                    </span>
                  ))}
                </div>

                <div style={{ border: '1px solid #000', padding: '0.45rem 0.6rem', marginTop: '0.45rem', fontSize: '8.5pt', borderRadius: '4px', background: '#fafafa' }}>
                  <div><strong>Sınava Katılan:</strong> ....................................................................................................</div>
                  <div style={{ marginTop: '0.2rem' }}><strong>Sınava Katılmayan:</strong> .................................................................................................</div>
                </div>

                <div style={{ marginTop: '0.55rem', display: 'flex', justifyContent: 'flex-end' }}>
                  <div style={{ border: '1px solid #000', padding: '0.35rem 0.7rem', textAlign: 'center', width: '175px', borderRadius: '4px' }}>
                    <div style={{ fontSize: '8pt', fontWeight: 800 }}>GÖZETMEN İMZA</div>
                    <div style={{ height: '18px' }} />
                    <div style={{ fontSize: '7pt', color: '#475569' }}>Teslim Eden / Teslim Alan</div>
                  </div>
                </div>
              </div>
            );
          })}

        {/* 2. KAPI LİSTESİ */}
        {activeTab === 'door' &&
          roomGroups.map((room, rIdx) => (
            <div
              key={room.room_key}
              className={`room-sheet ${pageBreakPerRoom && rIdx < roomGroups.length - 1 ? 'page-break' : ''}`}
              style={{ background: '#fff', border: '2px solid #000', padding: '0.9rem', marginBottom: '1.25rem', borderRadius: '6px' }}
            >
              <div style={{ borderBottom: '2px solid #000', paddingBottom: '0.4rem', marginBottom: '0.6rem', textAlign: 'center' }}>
                <h3 style={{ margin: 0, fontSize: '11.5pt', fontWeight: 800 }}>
                  {room.room_label.toUpperCase()} — KAPI LİSTESİ ({formatDateTr(filterDate)} · {filterSession}. Seans)
                </h3>
                <div style={{ fontSize: '8.5pt', fontWeight: 600 }}>Kapasite: {room.students.length} Aday · Saat: {room.time_range}</div>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9pt' }}>
                <thead>
                  <tr style={{ background: '#eee' }}>
                    <th style={{ border: '1px solid #000', padding: '5px', width: '65px', textAlign: 'center' }}>SIRA</th>
                    <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>ADAY ADI SOYADI</th>
                    <th style={{ border: '1px solid #000', padding: '5px', width: '90px', textAlign: 'center' }}>SINIF</th>
                  </tr>
                </thead>
                <tbody>
                  {room.students.map((st) => (
                    <tr key={st.id}>
                      <td style={{ border: '1px solid #000', padding: '4px 6px', textAlign: 'center', fontWeight: 700 }}>{st.displaySeatNo}</td>
                      <td style={{ border: '1px solid #000', padding: '4px 6px', fontWeight: 600 }}>{st.full_name}</td>
                      <td style={{ border: '1px solid #000', padding: '4px 6px', textAlign: 'center' }}>{st.grade || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {/* 3. OPTİK TOPLAMA KAĞIDI */}
        {activeTab === 'optics' && (
          <div style={{ background: '#fff', border: '1px solid #cbd5e1', padding: '1rem', borderRadius: '8px' }}>
            <div style={{ border: '2px solid #000', padding: '0.55rem', textAlign: 'center', marginBottom: '0.85rem', background: '#fafafa' }}>
              <h3 style={{ margin: 0, fontSize: '11.5pt', fontWeight: 800 }}>OPTİK TOPLAMA VE YOKLAMA KAĞIDI</h3>
              <div style={{ fontSize: '8.8pt', fontWeight: 700 }}>TARİH: {formatDateTr(filterDate)}</div>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '8.5pt' }}>
              <thead>
                <tr style={{ background: '#e5e7eb' }}>
                  <th style={{ border: '1px solid #000', padding: '5px', width: '48px', textAlign: 'center' }}>Sıra</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Seans</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Sınıf</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Salon</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>Gözetmen</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Mevcut</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Gelen</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Gelm.</th>
                  <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>Optik</th>
                </tr>
              </thead>
              <tbody>
                {SESSIONS.flatMap((s) => getRoomsForSlot(filterDate, s)).map((rm, idx) => (
                  <tr key={`${rm.session_no}-${rm.room_key}`}>
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'center', fontWeight: 700 }}>{idx + 1}</td>
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>{rm.session_no}. Seans</td>
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>{rm.gradesArr.join(', ') || '-'}</td>
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'center', fontWeight: 700 }}>{rm.room_label}</td>
                    <td style={{ border: '1px solid #000', padding: '5px' }}>{rm.invigilators.map((i) => i.invigilator_name).join(', ') || '-'}</td>
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'center', fontWeight: 700 }}>{rm.count}</td>
                    <td style={{ border: '1px solid #000', padding: '5px' }} />
                    <td style={{ border: '1px solid #000', padding: '5px' }} />
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'center' }}>[ &nbsp; ]</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default CandidateExamManager;
