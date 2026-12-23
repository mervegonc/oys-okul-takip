import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../supabase';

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

const CandidateExamManager = () => {
  const [activeTab, setActiveTab] = useState('attendance'); // 'upload' | 'attendance' | 'door' | 'invigilators'
  const [records, setRecords] = useState([]);
  const [invigilators, setInvigilators] = useState([]);
  const [sessionFee, setSessionFee] = useState(500);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Filtreler
  const [filterDate, setFilterDate] = useState('2027-01-09');
  const [filterSession, setFilterSession] = useState('1');
  const [filterGrade, setFilterGrade] = useState('ALL');
  const [filterRoom, setFilterRoom] = useState('ALL');

  // Gözetmen ekleme formu
  const [invRoomKey, setInvRoomKey] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState('Gözetmen');

  // Upload seçeneği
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

  // Seçili gün + seansta Excel'den gelen benzersiz salonlar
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

  // Soyad sıralı aday listesi
  const filteredCandidates = useMemo(() => {
    return records
      .filter((r) => {
        if (r.session_date !== filterDate) return false;
        if (String(r.session_no) !== String(filterSession)) return false;
        if (filterGrade !== 'ALL' && r.grade !== filterGrade) return false;
        if (filterRoom !== 'ALL' && r.room_key !== filterRoom) return false;
        return true;
      })
      .sort((a, b) => {
        const s = trSort(a.surname, b.surname);
        return s !== 0 ? s : trSort(a.full_name, b.full_name);
      });
  }, [records, filterDate, filterSession, filterGrade, filterRoom]);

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

  // Gözetmen bazlı seans sayısı ve ücret özeti (6 seans kalan vs daha az kalan)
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

  return (
    <div style={{ padding: 16, maxWidth: 1300, margin: '0 auto', fontFamily: 'sans-serif' }}>
      <style>{`@media print { .no-print { display: none !important; } }`}</style>

      <div className="no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div>
          <h2 style={{ margin: 0 }}>Aday Sınavı Yönetimi (Geçici / Bağımsız)</h2>
          <small style={{ color: '#555' }}>Toplam kayıt: {records.length} | {statusMsg || (loading ? 'Yükleniyor...' : 'Hazır')}</small>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={() => setActiveTab('upload')}>Excel Yükle</button>
          <button onClick={() => setActiveTab('attendance')}>Sınıf Yoklama</button>
          <button onClick={() => setActiveTab('door')}>Kapı Listesi (TC'siz)</button>
          <button onClick={() => setActiveTab('invigilators')}>Gözetmen & İmza/Ücret</button>
          <button onClick={() => window.print()}>Yazdır</button>
        </div>
      </div>

      {/* Ortak Gün / Seans / Salon Filtresi */}
      <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16, padding: 12, background: '#f5f7fa', borderRadius: 8 }}>
        <label>
          Gün:{' '}
          <select value={filterDate} onChange={(e) => { setFilterDate(e.target.value); setFilterRoom('ALL'); }}>
            <option value="2027-01-09">09.01.2027</option>
            <option value="2027-01-10">10.01.2027</option>
          </select>
        </label>
        <label>
          Seans:{' '}
          <select value={filterSession} onChange={(e) => { setFilterSession(e.target.value); setFilterRoom('ALL'); }}>
            <option value="1">1. Seans (09:00)</option>
            <option value="2">2. Seans (12:00)</option>
            <option value="3">3. Seans (15:00)</option>
          </select>
        </label>
        {(activeTab === 'attendance' || activeTab === 'door') && (
          <>
            <label>
              Sınıf:{' '}
              <select value={filterGrade} onChange={(e) => setFilterGrade(e.target.value)}>
                <option value="ALL">Tümü</option>
                {gradesInSession.map((g) => <option key={g} value={g}>{g}. Sınıf</option>)}
              </select>
            </label>
            <label>
              Salon:{' '}
              <select value={filterRoom} onChange={(e) => setFilterRoom(e.target.value)}>
                <option value="ALL">Tümü</option>
                {sessionRooms.map((rm) => (
                  <option key={rm.room_key} value={rm.room_key}>{rm.room_label} ({rm.count})</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {activeTab === 'upload' && (
        <div style={{ padding: 16, border: '1px solid #ddd', borderRadius: 8 }}>
          <h3>Excel Dosyasını Ayrı Tabloya Yükle</h3>
          <label style={{ display: 'block', marginBottom: 12 }}>
            <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} /> Mevcut aday sınavı kayıtlarını temizleyip yeniden yükle
          </label>
          <input type="file" accept=".xlsx,.xls" onChange={handleExcelUpload} />
        </div>
      )}

      {activeTab === 'attendance' && (
        <div>
          <h3>Sınıf Yoklama Listesi (Soyad Sıralı) — {filterDate} / {filterSession}. Seans ({filteredCandidates.length} aday)</h3>
          <table width="100%" border="1" cellPadding="6" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th>Sıra</th>
                <th>TC Kimlik No</th>
                <th>Aday Adı Soyadı</th>
                <th>Sınıf</th>
                <th>Salon</th>
                <th>Sıra No</th>
                <th>Yoklama</th>
              </tr>
            </thead>
            <tbody>
              {filteredCandidates.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td>{r.tc_no}</td>
                  <td>{r.full_name}</td>
                  <td>{r.grade}</td>
                  <td>{r.room_raw}</td>
                  <td>{r.seat_no}</td>
                  <td>
                    <select value={r.attendance_status} onChange={(e) => handleAttendanceChange(r.id, e.target.value)}>
                      <option value="Girilmedi">Girilmedi</option>
                      <option value="Geldi">Geldi</option>
                      <option value="Gelmedi">Gelmedi</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'door' && (
        <div>
          <h3>Kapı Listesi (TC'siz / Yoklamasız — Soyad Sıralı) — {filterDate} / {filterSession}. Seans</h3>
          <table width="100%" border="1" cellPadding="6" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th>Sıra</th>
                <th>Aday Adı Soyadı</th>
                <th>Sınıf</th>
                <th>Salon</th>
                <th>Sıra No</th>
              </tr>
            </thead>
            <tbody>
              {filteredCandidates.map((r, i) => (
                <tr key={r.id}>
                  <td>{i + 1}</td>
                  <td>{r.full_name}</td>
                  <td>{r.grade}</td>
                  <td>{r.room_raw}</td>
                  <td>{r.seat_no}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'invigilators' && (
        <div style={{ display: 'grid', gap: 20 }}>
          <form onSubmit={handleAddInvigilator} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: 12, border: '1px solid #ddd', borderRadius: 8 }}>
            <select value={invRoomKey} onChange={(e) => setInvRoomKey(e.target.value)} required>
              <option value="">Salon seçin...</option>
              {sessionRooms.map((rm) => (
                <option key={rm.room_key} value={rm.room_key}>{rm.room_label} ({rm.count} aday)</option>
              ))}
            </select>
            <input placeholder="Gözetmen Adı Soyadı" value={invName} onChange={(e) => setInvName(e.target.value)} required />
            <select value={invRole} onChange={(e) => setInvRole(e.target.value)}>
              <option value="Gözetmen">Gözetmen</option>
              <option value="Salon Başkanı">Salon Başkanı</option>
            </select>
            <button type="submit">Gözetmen Ekle</button>
          </form>

          <div>
            <h3>Seans / Salon Gözetmen & İmza Listesi ({filterDate} — {filterSession}. Seans)</h3>
            <table width="100%" border="1" cellPadding="6" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th>Salon</th>
                  <th>Gözetmen</th>
                  <th>Görev</th>
                  <th>İmza</th>
                  <th className="no-print">İşlem</th>
                </tr>
              </thead>
              <tbody>
                {currentSlotInvigilators.map((inv) => (
                  <tr key={inv.id}>
                    <td>{inv.room_label}</td>
                    <td>{inv.invigilator_name}</td>
                    <td>{inv.role_type}</td>
                    <td>
                      <button className="no-print" onClick={() => handleToggleSign(inv)}>
                        {inv.signed_at ? 'İmzalandı ✓' : 'İmza Onayla'}
                      </button>
                      <span>{inv.signed_at ? ` (${new Date(inv.signed_at).toLocaleTimeString('tr-TR')})` : ' ________'}</span>
                    </td>
                    <td className="no-print">
                      <button onClick={() => handleDeleteInvigilator(inv.id)}>Sil</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ margin: 0 }}>Gözetmen Seans & Ücret Hesabı</h3>
              <label className="no-print">
                Seans Başı Ücret (TL):{' '}
                <input type="number" value={sessionFee} onChange={(e) => setSessionFee(Number(e.target.value))} style={{ width: 100 }} />
              </label>
            </div>
            <table width="100%" border="1" cellPadding="6" style={{ borderCollapse: 'collapse', marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Gözetmen</th>
                  <th>Toplam Seans (Max 6)</th>
                  <th>İmzalı Seans</th>
                  <th>Tahmini Tutar</th>
                </tr>
              </thead>
              <tbody>
                {payrollSummary.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}</td>
                    <td>{p.sessions}</td>
                    <td>{p.signed}</td>
                    <td>{p.totalFee.toLocaleString('tr-TR')} TL</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default CandidateExamManager;
