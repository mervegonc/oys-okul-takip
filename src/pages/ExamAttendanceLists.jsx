import React, { useState, useEffect } from 'react';
import { supabase } from '../supabase';
import * as XLSX from 'xlsx';

const ExamAttendanceLists = () => {
  const [exams, setExams] = useState([]);
  const [selectedExam, setSelectedExam] = useState(null);
  const [seatingPlan, setSeatingPlan] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [studentMap, setStudentMap] = useState({});
  const [examGrades, setExamGrades] = useState({});
  const [loading, setLoading] = useState(false);

  const [activeTab, setActiveTab] = useState('attendance');
  const [showRoomCode, setShowRoomCode] = useState(true);
  const [examCategory, setExamCategory] = useState('akademik_lise');

  // Dinamik Sütun Göster/Gizle State'leri
  const [showCopyColumn, setShowCopyColumn] = useState(true);
  const [showPhoneColumn, setShowPhoneColumn] = useState(true);
  const [showDoorRoomColumn, setShowDoorRoomColumn] = useState(true);
  const [showDoorEnglishColumn, setShowDoorEnglishColumn] = useState(false);
  const [showDoorSecondLangColumn, setShowDoorSecondLangColumn] = useState(false);

  const [invigilators, setInvigilators] = useState({});
  const [savedInvigilatorsList, setSavedInvigilatorsList] = useState([]);

  // Geçici TC Eşleme State'i
  const [tempTcMap, setTempTcMap] = useState({});
  const [isTcLoaded, setIsTcLoaded] = useState(false);
  const [loadedFileName, setLoadedFileName] = useState('');

  // Çakışma Grupları Verileri
  const [conflictStudentIds, setConflictStudentIds] = useState(new Set());
  const [conflictingStudentsDetails, setConflictingStudentsDetails] = useState([]);

  // Salon Yoklama Listesi Düzenlenebilir Başlık State'i
  const [customHeaderTitles, setCustomHeaderTitles] = useState({});

  // Soyad sıralı listede sınıf bazlı ayrı yazdırma state'i
  const [surnamePrintGrade, setSurnamePrintGrade] = useState('all');

  useEffect(() => {
    fetchExams();
    fetchRooms();
    fetchAllStudentsData();
  }, []);

  useEffect(() => {
    if (selectedExam) {
      fetchExamInvigilators(selectedExam.id);
      fetchSavedInvigilators();
      fetchConflictGroupsData();
      setTempTcMap({});
      setIsTcLoaded(false);
      setLoadedFileName('');
      setCustomHeaderTitles({});
      setSurnamePrintGrade('all');
    }
  }, [selectedExam]);

  useEffect(() => {
    const resetPrintFilter = () => setSurnamePrintGrade('all');
    window.addEventListener('afterprint', resetPrintFilter);
    return () => window.removeEventListener('afterprint', resetPrintFilter);
  }, []);

  const fetchConflictGroupsData = async () => {
    try {
      let { data: groups, error } = await supabase.from('conflict_groups').select('*');
      if (error) {
        const altRes = await supabase.from('student_conflict_groups').select('*');
        groups = altRes.data;
      }

      if (!groups) {
        setConflictStudentIds(new Set());
        setConflictingStudentsDetails([]);
        return;
      }

      const conflictIds = new Set();
      const conflictList = [];

      groups.forEach(group => {
        let studentsInGroup = [];
        if (typeof group.students === 'string') {
          try { studentsInGroup = JSON.parse(group.students); } catch (e) {}
        } else if (Array.isArray(group.students)) {
          studentsInGroup = group.students;
        } else if (group.student_ids) {
          studentsInGroup = Array.isArray(group.student_ids) ? group.student_ids : JSON.parse(group.student_ids || '[]');
        }

        studentsInGroup.forEach(st => {
          const rawId = String(st.id || st.studentId || st.student_id || st.tc || st.no || st).trim();
          if (rawId) {
            conflictIds.add(rawId);
            const dbSt = studentMap[rawId] || {};
            const fullName = st.name || st.fullName || `${dbSt.first_name || ''} ${dbSt.last_name || ''}`.trim() || 'İsimsiz Öğrenci';
            const studentNo = dbSt.student_no || st.no || st.studentNo || '-';
            const gradeClass = dbSt.grade && dbSt.class ? `${dbSt.grade}-${dbSt.class}` : (st.class || '-');

            conflictList.push({
              groupName: group.name || group.title || 'Çakışma Grubu',
              studentNo,
              fullName,
              gradeClass,
              rawKey: rawId
            });
          }
        });
      });

      setConflictStudentIds(conflictIds);
      setConflictingStudentsDetails(conflictList);
    } catch (err) {
      console.warn('Çakışma grupları verisi çekilirken hata:', err);
    }
  };

  const handleTcExcelUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target.result;
        const workbook = XLSX.read(bstr, { type: 'binary' });
        const wsname = workbook.SheetNames[0];
        const ws = workbook.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws, { header: 1 });

        const newTcMap = {};
        let loadedStudentCount = 0;

        let headerRowIndex = data.findIndex(row =>
          row && row.some(cell => {
            const s = String(cell || '').trim().toLocaleUpperCase('tr-TR');
            return s.includes('TC') || s.includes('KIMLIK') || s.includes('NUMARA') || s.includes('NO');
          })
        );

        if (headerRowIndex !== -1) {
          const headers = data[headerRowIndex].map(h => String(h || '').trim().toLocaleUpperCase('tr-TR'));
          const tcIdx = headers.findIndex(h => h.includes('TC') || h.includes('KİMLİK'));
          const noIdx = headers.findIndex(h => h.includes('NO') || h.includes('NUMARA') || h.includes('ÖĞRENCİ NO'));
          const nameIdx = headers.findIndex(h => h.includes('AD') || h.includes('SOYAD') || h.includes('ÖĞRENCİ'));

          if (tcIdx !== -1) {
            for (let i = headerRowIndex + 1; i < data.length; i++) {
              const r = data[i];
              if (!r) continue;
              const tcVal = String(r[tcIdx] || '').trim();

              if (/^\d{11}$/.test(tcVal)) {
                loadedStudentCount++;
                if (noIdx !== -1 && r[noIdx]) {
                  newTcMap[String(r[noIdx]).trim()] = tcVal;
                }
                if (nameIdx !== -1 && r[nameIdx]) {
                  newTcMap[String(r[nameIdx]).trim().toLocaleUpperCase('tr-TR')] = tcVal;
                }
                r.forEach(cell => {
                  const c = String(cell || '').trim();
                  if (c) {
                    newTcMap[c] = tcVal;
                    newTcMap[c.toLocaleUpperCase('tr-TR')] = tcVal;
                  }
                });
              }
            }
          }
        }

        if (loadedStudentCount === 0) {
          data.forEach((row) => {
            if (!row || row.length === 0) return;
            let foundTc = '';
            let foundNo = '';
            let foundName = '';

            row.forEach(cellVal => {
              const val = String(cellVal || '').trim();
              if (/^\d{11}$/.test(val)) foundTc = val;
              else if (/^\d{1,6}$/.test(val) && !foundNo) foundNo = val;
              else if (val.length > 3 && isNaN(val) && !foundName) foundName = val;
            });

            if (foundTc) {
              loadedStudentCount++;
              if (foundNo) newTcMap[foundNo] = foundTc;
              if (foundName) newTcMap[foundName.toLocaleUpperCase('tr-TR')] = foundTc;
              row.forEach(cell => {
                const c = String(cell || '').trim();
                if (c) {
                  newTcMap[c] = foundTc;
                  newTcMap[c.toLocaleUpperCase('tr-TR')] = foundTc;
                }
              });
            }
          });
        }

        setTempTcMap(newTcMap);
        setIsTcLoaded(true);
        setLoadedFileName(file.name);
        alert(`Başarıyla ${loadedStudentCount} öğrencinin TC eşlemesi yüklendi!`);
      } catch (err) {
        console.error('Excel okuma hatası:', err);
        alert('Excel dosyası okunurken bir hata oluştu.');
      }
    };
    reader.readAsBinaryString(file);
  };

  const getStudentTc = (st, det) => {
    if (!isTcLoaded) return '';
    const noKey = String(det.studentNo || '').trim();
    const nameKey = String(det.nameFirstFormat || '').trim().toLocaleUpperCase('tr-TR');
    const fullNameKey = String(det.fullName || '').trim().toLocaleUpperCase('tr-TR');
    const surnameFirstKey = String(det.surnameFirstFormat || '').trim().toLocaleUpperCase('tr-TR');

    return tempTcMap[noKey] || tempTcMap[nameKey] || tempTcMap[fullNameKey] || tempTcMap[surnameFirstKey] || st.tc || st.tc_no || st.tcNo || '';
  };

  const fetchExamInvigilators = async (examId) => {
    try {
      const { data, error } = await supabase
        .from('exam_invigilators')
        .select('*')
        .eq('exam_id', examId);

      if (!error && data) {
        const invMap = {};
        data.forEach(item => {
          invMap[item.room_name] = item.invigilator_name;
        });
        setInvigilators(invMap);
      }
    } catch (err) {
      console.error('Gözetmenler yüklenirken hata:', err);
    }
  };

  const fetchSavedInvigilators = async () => {
    try {
      const { data, error } = await supabase
        .from('exam_invigilators')
        .select('invigilator_name');

      if (!error && data) {
        const uniqueNames = [...new Set(data.map(item => item.invigilator_name))].sort();
        setSavedInvigilatorsList(uniqueNames);
      }
    } catch (err) {
      console.warn('Gözetmen havuzu okunamadı:', err);
    }
  };

  const fetchRooms = async () => {
    try {
      const { data, error } = await supabase.from('rooms').select('*');
      if (!error && data) setRooms(data);
    } catch (err) {
      console.warn('Rooms okunamadı:', err);
    }
  };

  const fetchAllStudentsData = async () => {
    try {
      const { data, error } = await supabase.from('students').select('*');
      if (!error && data) {
        const map = {};
        data.forEach(st => {
          if (st.id) map[String(st.id)] = st;
          if (st.tc_no) map[String(st.tc_no).trim()] = st;
          if (st.student_no) map[String(st.student_no).trim()] = st;
        });
        setStudentMap(map);
        return map;
      }
    } catch (err) {
      console.error('Öğrenciler tablosundan veri çekilemedi:', err);
    }
    return {};
  };

  const fetchExams = async () => {
    setLoading(true);
    try {
      const currentStudentMap = await fetchAllStudentsData();

      const { data: examData, error: examError } = await supabase
        .from('exams')
        .select('*')
        .order('created_at', { ascending: false });

      if (examError) throw examError;
      setExams(examData || []);

      if (examData && examData.length > 0) {
        const examIds = examData.map(e => e.id);
        const { data: plansData } = await supabase
          .from('seating_plans')
          .select('exam_id, assignments')
          .in('exam_id', examIds);

        if (plansData) {
          const gradesMap = {};
          plansData.forEach(plan => {
            let assignmentsArr = [];
            if (typeof plan.assignments === 'string') {
              try { assignmentsArr = JSON.parse(plan.assignments); } catch (e) {}
            } else if (Array.isArray(plan.assignments)) {
              assignmentsArr = plan.assignments;
            }

            const grades = new Set();
            assignmentsArr.forEach(st => {
              const rawId = String(st.studentId || st.student_id || st.id || '').trim();
              const rawTc = String(st.tc || st.tc_no || st.tcNo || '').trim();
              const rawNo = String(st.no || st.student_no || st.studentNo || st.school_number || '').trim();
              const dbSt = currentStudentMap[rawId] || currentStudentMap[rawTc] || currentStudentMap[rawNo];

              if (!dbSt) return;

              const grade = dbSt.grade || st.grade || st.sinif;
              if (grade) grades.add(String(grade).replace('.', '').trim());
            });

            const sortedGrades = Array.from(grades).sort((a, b) => a - b);
            if (sortedGrades.length > 0) {
              gradesMap[plan.exam_id] = sortedGrades.length === 1
                ? `${sortedGrades[0]}. Sınıf`
                : `${sortedGrades.join('-')}. Sınıflar`;
            }
          });
          setExamGrades(gradesMap);
        }
      }
    } catch (err) {
      console.error('Sınavlar yüklenirken hata:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectExam = async (exam) => {
    setSelectedExam(exam);
    setLoading(true);
    try {
      await fetchAllStudentsData();

      const { data, error } = await supabase
        .from('seating_plans')
        .select('*')
        .eq('exam_id', exam.id)
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) throw error;

      const plan = data && data.length > 0 ? data[0] : null;
      let parsedAssignments = [];

      if (plan) {
        if (typeof plan.assignments === 'string') {
          parsedAssignments = JSON.parse(plan.assignments);
        } else if (Array.isArray(plan.assignments)) {
          parsedAssignments = plan.assignments;
        }
        plan.assignments = parsedAssignments;
      }
      setSeatingPlan(plan);
    } catch (err) {
      console.error('Oturma planı alınamadı:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleInvigilatorChange = async (roomName, val) => {
    setInvigilators(prev => ({ ...prev, [roomName]: val }));

    if (!selectedExam) return;

    try {
      const { data: existing } = await supabase
        .from('exam_invigilators')
        .select('id')
        .eq('exam_id', selectedExam.id)
        .eq('room_name', roomName)
        .maybeSingle();

      if (existing) {
        await supabase
          .from('exam_invigilators')
          .update({ invigilator_name: val })
          .eq('id', existing.id);
      } else if (val.trim() !== '') {
        await supabase
          .from('exam_invigilators')
          .insert([{
            exam_id: selectedExam.id,
            room_name: roomName,
            invigilator_name: val
          }]);
      }
      fetchSavedInvigilators();
    } catch (err) {
      console.error('Gözetmen kaydedilirken hata:', err);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handlePrintGrade = (gradeKey) => {
    setSurnamePrintGrade(gradeKey);
    setTimeout(() => {
      window.print();
    }, 60);
  };

  const formatTrack = (track) => {
    if (!track) return '-';
    const tr = String(track).trim().toLowerCase();
    if (tr.includes('say')) return 'SAY';
    if (tr.includes('eş') || tr.includes('es') || tr.includes('ea')) return 'EA';
    if (tr.includes('söz') || tr.includes('soz')) return 'SÖZ';
    if (tr.includes('dil')) return 'DİL';
    return String(track).toUpperCase();
  };

  const getStudentDetails = (st) => {
    const rawId = String(st.studentId || st.student_id || st.id || '').trim();
    const rawTc = String(st.tc || st.tc_no || st.tcNo || '').trim();
    const rawNo = String(st.no || st.student_no || st.studentNo || st.school_number || '').trim();

    const dbSt = studentMap[rawId] || studentMap[rawTc] || studentMap[rawNo] || {};

    const studentNo = dbSt.student_no || st.student_no || st.no || st.studentNo || '-';

    let firstName = dbSt.first_name || st.first_name || st.ad || '';
    let lastName = dbSt.last_name || st.last_name || st.soyad || '';
    let fullName = st.studentName || st.student_name || st.fullName || '';

    if (dbSt.first_name || dbSt.last_name) {
      fullName = `${dbSt.first_name || ''} ${dbSt.last_name || ''}`.trim();
    }

    if (!fullName) {
      fullName = `${firstName} ${lastName}`.trim() || 'İsimsiz Öğrenci';
    }

    if (!lastName && fullName) {
      const parts = fullName.trim().split(' ');
      if (parts.length > 1) {
        lastName = parts.pop();
        firstName = parts.join(' ');
      } else {
        firstName = fullName;
      }
    }

    const surnameFirstFormat = lastName ? `${lastName.toUpperCase()}, ${firstName}` : fullName;
    const nameFirstFormat = `${firstName} ${lastName}`.trim();

    const grade = dbSt.grade || st.grade || st.sinif || '';
    const className = dbSt.class || st.className || st.sube || '';
    const rawField = dbSt.field || st.field || st.alan || st.track || st.department || '';
    const englishLevel = dbSt.english_level || dbSt.ingilizce_seviye || st.englishLevel || st.ing_seviye || '-';
    const secondLanguage = dbSt.second_lang || dbSt.second_language || dbSt.ikinci_yabanci_dil || st.secondLanguage || st.ikinci_dil || '-';

    return {
      studentNo,
      fullName,
      surnameFirstFormat,
      nameFirstFormat,
      grade,
      className,
      track: formatTrack(rawField),
      englishLevel,
      secondLanguage
    };
  };

  const getRoomName = (item) => {
    const rawRoomId = item.roomId || item.room_id || item.salon_id || item.roomName || item.room_name || item.salon;
    if (rooms && rooms.length > 0 && rawRoomId) {
      const foundInDb = rooms.find(r => String(r.id) === String(rawRoomId) || String(r.name) === String(rawRoomId));
      if (foundInDb && foundInDb.name) return foundInDb.name;
    }
    return rawRoomId || 'Tanımsız Salon';
  };

  const getRoomDetailsObj = (item) => {
    const rawRoomId = item.roomId || item.room_id || item.salon_id || item.roomName || item.room_name || item.salon;
    let roomName = rawRoomId || 'Tanımsız Salon';
    let roomCode = '';

    if (rooms && rooms.length > 0 && rawRoomId) {
      const foundInDb = rooms.find(r => String(r.id) === String(rawRoomId) || String(r.name) === String(rawRoomId));
      if (foundInDb) {
        if (foundInDb.name) roomName = foundInDb.name;
        const dbClass = foundInDb.class;
        if (dbClass && String(dbClass).toUpperCase() !== 'EMPTY') {
          roomCode = dbClass;
        } else {
          roomCode = foundInDb.room_code || foundInDb.code || foundInDb.sube_kodu || foundInDb.branch_code || foundInDb.short_code || '';
        }
      }
    }
    return { roomName, roomCode };
  };

  const formatRoomDisplay = (item) => {
    const { roomName, roomCode } = getRoomDetailsObj(item);
    if (showRoomCode && roomCode) {
      return `${roomName} (${roomCode})`;
    }
    return roomName;
  };

  const getGradeSummary = (studentList) => {
    const grades = new Set();
    studentList.forEach(st => {
      const det = getStudentDetails(st);
      if (det.grade) grades.add(String(det.grade).replace('.', ''));
    });

    const sortedGrades = Array.from(grades).sort((a, b) => a - b);
    if (sortedGrades.length === 0) return 'Tüm Sınıflar';
    if (sortedGrades.length === 1) return `${sortedGrades[0]}. Sınıf`;
    return `${sortedGrades.join(' , ')}. Sınıf`;
  };

  const getDefaultHeaderTitle = (roomDisplayStr, gradeSummary) => {
    if (examCategory === 'akademik_ortaokul_sozel') {
      return `${selectedExam.title} - ${gradeSummary} (SÖZEL OTURUMU) - ${roomDisplayStr.toUpperCase()} YOKLAMA LİSTESİ`;
    }
    if (examCategory === 'akademik_ortaokul_sayisal') {
      return `${selectedExam.title} - ${gradeSummary} (SAYISAL OTURUMU) - ${roomDisplayStr.toUpperCase()} YOKLAMA LİSTESİ`;
    }
    return `${selectedExam.title} - ${gradeSummary} - ${roomDisplayStr.toUpperCase()} YOKLAMA LİSTESİ`;
  };

  const rawAssignments = seatingPlan?.assignments || [];
  const targetGradeStr = String(selectedExam?.grade || selectedExam?.sinif || '').replace(/\D/g, '');

  const assignments = rawAssignments.filter(st => {
    const rawId = String(st.studentId || st.student_id || st.id || '').trim();
    const rawTc = String(st.tc || st.tc_no || st.tcNo || '').trim();
    const rawNo = String(st.no || st.student_no || st.studentNo || st.school_number || '').trim();

    const dbSt = studentMap[rawId] || studentMap[rawTc] || studentMap[rawNo];
    if (!dbSt) return false;

    if (targetGradeStr) {
      const studentGrade = String(dbSt.grade || st.grade || st.sinif || '').replace(/\D/g, '');
      if (studentGrade && studentGrade !== targetGradeStr) {
        return false;
      }
    }

    return true;
  });

  const unmatchedCount = rawAssignments.length - assignments.length;

  const groupedByRoom = assignments.reduce((acc, curr) => {
    const roomName = getRoomName(curr);
    if (!acc[roomName]) acc[roomName] = [];
    acc[roomName].push(curr);
    return acc;
  }, {});

  Object.keys(groupedByRoom).forEach(room => {
    groupedByRoom[room].sort((a, b) => {
      const seatA = parseInt(a.seatNumber || a.seat_number || 9999, 10);
      const seatB = parseInt(b.seatNumber || b.seat_number || 9999, 10);
      return seatA - seatB;
    });
  });

  const groupedByClassroom = assignments.reduce((acc, curr) => {
    const det = getStudentDetails(curr);
    const classKey = det.grade && det.className ? `${det.grade}-${det.className}` : 'Diğer';
    if (!acc[classKey]) acc[classKey] = [];
    acc[classKey].push({ ...curr, roomDisplay: formatRoomDisplay(curr), det });
    return acc;
  }, {});

  const totalRoomStudentsCount = Object.values(groupedByRoom).reduce((acc, list) => acc + list.length, 0);
  const totalDoorStudentsCount = Object.values(groupedByClassroom).reduce((acc, list) => acc + list.length, 0);
  const isDataConsistent = totalRoomStudentsCount === totalDoorStudentsCount && unmatchedCount === 0;

  // Soyad ve İsim sıralı listeleri sınıf seviyesine göre ayrı gruplama
  const getGroupedSortedByGrade = (sortMode) => {
    const groups = {};
    assignments.forEach(st => {
      const det = getStudentDetails(st);
      const gradeKey = String(det.grade || '').replace('.', '').trim() || 'Diğer';
      if (!groups[gradeKey]) groups[gradeKey] = [];
      groups[gradeKey].push({ st, det });
    });

    const sortedKeys = Object.keys(groups).sort((a, b) => {
      if (a === 'Diğer') return 1;
      if (b === 'Diğer') return -1;
      const numA = parseInt(a, 10);
      const numB = parseInt(b, 10);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
      return a.localeCompare(b, 'tr', { numeric: true });
    });

    return sortedKeys.map(gradeKey => {
      const sortedStudents = [...groups[gradeKey]]
        .sort((a, b) => {
          if (sortMode === 'surname') {
            return a.det.surnameFirstFormat.localeCompare(b.det.surnameFirstFormat, 'tr', { sensitivity: 'base' });
          }
          return a.det.nameFirstFormat.localeCompare(b.det.nameFirstFormat, 'tr', { sensitivity: 'base' });
        })
        .map(item => item.st);

      return {
        gradeKey,
        gradeLabel: gradeKey === 'Diğer' ? 'Diğer Sınıflar' : `${gradeKey}. Sınıf`,
        students: sortedStudents
      };
    });
  };

  // SOYADA GÖRE SIRALAMA (geriye dönük uyumluluk için korundu)
  const getSortedBySurname = () => {
    return getGroupedSortedByGrade('surname').flatMap(g => g.students);
  };

  // İSME GÖRE SIRALAMA (geriye dönük uyumluluk için korundu)
  const getSortedByName = () => {
    return getGroupedSortedByGrade('name').flatMap(g => g.students);
  };

  const exportToExcel = (type) => {
    if (!selectedExam || assignments.length === 0) return;

    let dataToExport = [];
    let fileNameSuffix = 'Genel_Liste';

    if (type === 'attendance') {
      fileNameSuffix = 'Salon_Yoklama_Listesi';
      const allSortedAssignments = [];
      Object.keys(groupedByRoom).forEach(room => {
        allSortedAssignments.push(...groupedByRoom[room]);
      });

      dataToExport = allSortedAssignments.map((st, index) => {
        const det = getStudentDetails(st);
        const item = {
          'Sıra No': index + 1,
          'Salon Adı': formatRoomDisplay(st),
          'Masa Sıra No': st.seatNumber || st.seat_number || '',
          'Öğrenci No': det.studentNo,
        };
        if (isTcLoaded) item['TC Kimlik No'] = getStudentTc(st, det);
        item['Öğrenci Adı Soyadı'] = det.fullName;
        if (showCopyColumn) item['Kopya'] = '';
        if (showPhoneColumn) item['Telefon / Cihaz'] = '';
        item['Sınıf/Şube'] = `${det.grade}-${det.className}`;
        if (examCategory === 'akademik_lise') {
          item['Alan'] = det.track;
        }
        if (examCategory === 'sadece_ingilizce' || examCategory === 'ingilizce_ve_ikinci_dil') {
          item['İngilizce'] = det.englishLevel;
        }
        if (examCategory === 'sadece_ikinci_dil' || examCategory === 'ingilizce_ve_ikinci_dil') {
          item['2. Yabancı Dil'] = det.secondLanguage;
        }
        return item;
      });
    } else if (type === 'door') {
      fileNameSuffix = 'Kapi_Listeleri_Sube_Bazli';
      Object.keys(groupedByClassroom).sort().forEach(classKey => {
        groupedByClassroom[classKey].forEach((st, index) => {
          const item = {
            'Şube': classKey,
            'Sıra No': index + 1,
            'Öğrenci No': st.det.studentNo,
          };
          if (isTcLoaded) item['TC Kimlik No'] = getStudentTc(st, st.det);
          item['Öğrenci Adı Soyadı'] = st.det.fullName;
          if (showDoorEnglishColumn) {
            item['İngilizce'] = st.det.englishLevel;
            item['İng. Kontrol'] = '';
          }
          if (showDoorSecondLangColumn) {
            item['2. Yabancı Dil'] = st.det.secondLanguage;
            item['2. Dil Kontrol'] = '';
          }
          if (showDoorRoomColumn) {
            item['Gideceği Salon'] = st.roomDisplay;
          }
          dataToExport.push(item);
        });
      });
    } else if (type === 'surname') {
      fileNameSuffix = 'Soyad_Sirali_Liste_Sinif_Bazli';
      getGroupedSortedByGrade('surname').forEach(grp => {
        grp.students.forEach((st, index) => {
          const det = getStudentDetails(st);
          const item = {
            'Sınıf Seviyesi': grp.gradeLabel,
            'Sıra No': index + 1,
            'Öğrenci Soyadı, Adı': det.surnameFirstFormat,
            'Öğrenci No': det.studentNo,
            'Sınıf/Şube': `${det.grade}-${det.className}`
          };
          if (isTcLoaded) item['TC Kimlik No'] = getStudentTc(st, det);
          item['Salon Adı'] = formatRoomDisplay(st);
          item['Masa Sıra No'] = st.seatNumber || st.seat_number || '';
          dataToExport.push(item);
        });
      });
    } else if (type === 'name') {
      fileNameSuffix = 'Isim_Sirali_Liste_Sinif_Bazli';
      getGroupedSortedByGrade('name').forEach(grp => {
        grp.students.forEach((st, index) => {
          const det = getStudentDetails(st);
          const item = {
            'Sınıf Seviyesi': grp.gradeLabel,
            'Sıra No': index + 1,
            'Öğrenci Adı Soyadı': det.nameFirstFormat,
            'Öğrenci No': det.studentNo,
            'Sınıf/Şube': `${det.grade}-${det.className}`
          };
          if (isTcLoaded) item['TC Kimlik No'] = getStudentTc(st, det);
          item['Salon Adı'] = formatRoomDisplay(st);
          item['Masa Sıra No'] = st.seatNumber || st.seat_number || '';
          dataToExport.push(item);
        });
      });
    }

    const worksheet = XLSX.utils.json_to_sheet(dataToExport);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Liste');
    XLSX.writeFile(workbook, `${selectedExam.title}_${fileNameSuffix}.xlsx`);
  };

  const surnameGradeGroups = getGroupedSortedByGrade('surname');
  const nameGradeGroups = getGroupedSortedByGrade('name');
  const visibleSurnameGroups = surnameGradeGroups.filter(
    grp => surnamePrintGrade === 'all' || grp.gradeKey === surnamePrintGrade
  );

  return (
    <div className="lists-container" style={{ padding: '1.5rem', maxWidth: '1400px', margin: '0 auto', fontFamily: 'Segoe UI, Tahoma, Geneva, Verdana, sans-serif' }}>

      <style>{`
        @media print {
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
          }
          body * {
            visibility: hidden;
          }
          .print-area, .print-area * {
            visibility: visible !important;
          }
          .print-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
          }
          @page {
            size: A4 portrait;
            margin: 7mm;
          }
          .no-print, .no-print * {
            display: none !important;
            visibility: hidden !important;
          }
          .print-card {
            break-inside: auto !important;
            page-break-inside: auto !important;
            margin-bottom: 0 !important;
            border: none !important;
            padding: 0 !important;
          }
          .page-break {
            page-break-after: always !important;
            break-after: page !important;
          }
          .page-break:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
          table {
            width: 100% !important;
            border-collapse: collapse !important;
          }
          thead {
            display: table-header-group !important;
          }
          tr {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
          th, td {
            border: 1px solid #000 !important;
            padding: 3.5px 5px !important;
            font-size: 8.5pt !important;
            color: #000 !important;
            line-height: 1.2 !important;
          }
          th {
            background-color: #eee !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          input, .editable-title-input {
            border: none !important;
            background: transparent !important;
            outline: none !important;
          }
          .ea-highlight {
            background-color: #e2e8f0 !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
        }
      `}</style>

      <div className="no-print">
        <h2>📑 Yoklama ve Sınav Listeleri</h2>
        <p style={{ color: '#666' }}>Sınav salon, kapı, soyad ve isim sıralı listelerini yönetin, inceleyin ve Excel olarak indirin.</p>

        {/* 🛡️ VERİ TUTARLILIK PANELİ */}
        {selectedExam && (
          <div style={{
            background: isDataConsistent ? '#f0fdf4' : '#fef2f2',
            border: `1px solid ${isDataConsistent ? '#bbf7d0' : '#fecaca'}`,
            padding: '1rem 1.2rem',
            borderRadius: '8px',
            marginBottom: '1.5rem',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '1.5rem',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div>
              <h4 style={{ margin: '0 0 0.3rem 0', color: isDataConsistent ? '#166534' : '#991b1b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                {isDataConsistent ? '✅ Sistem Tutarlılık Sağlaması Başarılı' : '⚠️ UYARI: Veri Tutarsızlığı Tespit Edildi!'}
              </h4>
              <p style={{ margin: 0, fontSize: '0.85rem', color: isDataConsistent ? '#15803d' : '#b91c1c' }}>
                {isDataConsistent
                  ? 'Kapı listeleri ile salon yoklama listesindeki öğrenci sayıları tam olarak uyuşuyor.'
                  : 'Dikkat! Kapı listesi ile salon listesi toplamları eşleşmiyor.'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '1rem', fontSize: '0.9rem', fontWeight: '600', color: '#334155' }}>
              <div style={{ background: '#fff', padding: '0.4rem 0.8rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
                Salon Listesi: <span style={{ color: '#16a34a' }}>{totalRoomStudentsCount}</span>
              </div>
              <div style={{ background: '#fff', padding: '0.4rem 0.8rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
                Kapı Listesi: <span style={{ color: '#9333ea' }}>{totalDoorStudentsCount}</span>
              </div>
            </div>
          </div>
        )}

        {/* ⚡ ÇAKIŞMA GRUPLARI ÖZET TABLOSU */}
        {selectedExam && (
          <div style={{ background: '#fffbeb', border: '1px solid #fde68a', padding: '1rem 1.2rem', borderRadius: '8px', marginBottom: '1.5rem' }}>
            <h4 style={{ margin: '0 0 0.5rem 0', color: '#b45309', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '1rem' }}>
              ⚡ Çakışma Grubundaki Öğrenciler ({conflictingStudentsDetails.length})
            </h4>
            {conflictingStudentsDetails.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.85rem', color: '#65a30d' }}>Çakışma grubuna eklenmiş öğrenci bulunmuyor.</p>
            ) : (
              <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid #fcd34d', borderRadius: '6px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', background: '#fff' }}>
                  <thead>
                    <tr style={{ background: '#fef3c7', color: '#92400e', textAlign: 'left' }}>
                      <th style={{ padding: '6px 10px', width: '15%' }}>Öğrenci No</th>
                      <th style={{ padding: '6px 10px', width: '35%' }}>Adı Soyadı</th>
                      <th style={{ padding: '6px 10px', width: '20%' }}>Şube</th>
                      <th style={{ padding: '6px 10px', width: '30%' }}>Bulunduğu Çakışma Grubu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conflictingStudentsDetails.map((item, idx) => (
                      <tr key={idx} style={{ borderTop: '1px solid #fef3c7' }}>
                        <td style={{ padding: '5px 10px', fontWeight: 'bold' }}>{item.studentNo}</td>
                        <td style={{ padding: '5px 10px', color: '#b91c1c', fontWeight: 'bold' }}>★ {item.fullName}</td>
                        <td style={{ padding: '5px 10px' }}>{item.gradeClass}</td>
                        <td style={{ padding: '5px 10px', fontWeight: '600' }}>{item.groupName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {!selectedExam ? (
          <div style={{ marginTop: '1.5rem' }}>
            <h3>Lütfen Bir Sınav Seçin</h3>
            {loading ? <p>Sınavlar yükleniyor...</p> : (
              <div style={{ display: 'grid', gap: '1rem', marginTop: '1rem' }}>
                {exams.map(exam => (
                  <div
                    key={exam.id}
                    onClick={() => handleSelectExam(exam)}
                    style={{
                      padding: '1.2rem',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                      background: '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}
                  >
                    <div>
                      <h4 style={{ margin: 0, color: '#2b6cb0', fontSize: '1.1rem' }}>{exam.title}</h4>
                      <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', marginTop: '0.3rem' }}>
                        <span style={{ fontSize: '0.85rem', color: '#718096' }}>Tarih: {exam.date}</span>
                        {examGrades[exam.id] && (
                          <span style={{ fontSize: '0.85rem', color: '#2b6cb0', fontWeight: 'bold', background: '#ebf8ff', padding: '0.1rem 0.5rem', borderRadius: '4px' }}>
                            {examGrades[exam.id]}
                          </span>
                        )}
                      </div>
                    </div>
                    <button style={{ padding: '0.5rem 1rem', background: '#3182ce', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}>
                      Listeleri Aç →
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div>
            <button
              onClick={() => setSelectedExam(null)}
              style={{ padding: '0.4rem 0.8rem', background: '#e2e8f0', border: 'none', borderRadius: '4px', cursor: 'pointer', marginBottom: '1rem' }}
            >
              ← Sınav Seçimine Dön
            </button>

            {/* Üst Kontrol Paneli */}
            <div style={{ background: '#f8fafc', padding: '1.2rem', borderRadius: '8px', border: '1px solid #e2e8f0', marginBottom: '1.5rem', display: 'flex', flexWrap: 'wrap', gap: '1.5rem', alignItems: 'center' }}>
              <div>
                <label style={{ fontWeight: 'bold', fontSize: '0.85rem', display: 'block' }}>Sınav / Liste Kategorisi:</label>
                <select value={examCategory} onChange={(e) => setExamCategory(e.target.value)} style={{ padding: '0.4rem', borderRadius: '4px', border: '1px solid #ccc', fontWeight: 'bold' }}>
                  <option value="akademik_lise">Akademik Lise (Alanlı)</option>
                  <option value="akademik_lise_alansiz">Akademik Lise (Alansız - 9/10. Sınıflar)</option>
                  <option value="sadece_ingilizce">Sadece İngilizce</option>
                  <option value="sadece_ikinci_dil">Sadece 2. Yabancı Dil</option>
                  <option value="ingilizce_ve_ikinci_dil">İngilizce ve 2. Yabancı Dil</option>
                  <option value="akademik_ortaokul_sozel">Akademik Ortaokul Sözel</option>
                  <option value="akademik_ortaokul_sayisal">Akademik Ortaokul Sayısal</option>
                </select>
              </div>

              {/* GEÇİCİ TC YÜKLEME */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <label style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#d97706' }}>Geçici TC Listesi Yükle (Düşeyara İçin):</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <label style={{ padding: '0.4rem 0.8rem', background: isTcLoaded ? '#16a34a' : '#d97706', color: '#fff', borderRadius: '4px', cursor: 'pointer', fontSize: '0.9rem', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span>{isTcLoaded ? '✅ TC Listesi Yüklü' : '📂 TC Excel Seç'}</span>
                    <input type="file" accept=".xlsx, .xls" onChange={handleTcExcelUpload} style={{ display: 'none' }} />
                  </label>
                  {isTcLoaded && (
                    <button
                      onClick={() => { setTempTcMap({}); setIsTcLoaded(false); setLoadedFileName(''); }}
                      style={{ padding: '0.4rem 0.6rem', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem' }}
                    >
                      Kaldır
                    </button>
                  )}
                </div>
                {loadedFileName && <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Dosya: {loadedFileName}</span>}
              </div>

              {/* DİNAMİK SÜTUN GÖSTER / GİZLE BUTONLARI */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <label style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#1e293b' }}>Özel Sütun Ayarları:</label>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => setShowCopyColumn(!showCopyColumn)}
                    style={{ padding: '0.35rem 0.7rem', background: showCopyColumn ? '#0284c7' : '#94a3b8', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold' }}
                  >
                    {showCopyColumn ? '✓ Kopya Sütunu (Açık)' : '✕ Kopya Sütunu (Kapalı)'}
                  </button>
                  <button
                    onClick={() => setShowPhoneColumn(!showPhoneColumn)}
                    style={{ padding: '0.35rem 0.7rem', background: showPhoneColumn ? '#0284c7' : '#94a3b8', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold' }}
                  >
                    {showPhoneColumn ? '✓ Telefon/Cihaz (Açık)' : '✕ Telefon/Cihaz (Kapalı)'}
                  </button>
                  <button
                    onClick={() => setShowDoorRoomColumn(!showDoorRoomColumn)}
                    style={{ padding: '0.35rem 0.7rem', background: showDoorRoomColumn ? '#6b46c1' : '#94a3b8', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold' }}
                  >
                    {showDoorRoomColumn ? '✓ Kapı: Sınav Yerleri (Açık)' : '✕ Kapı: Sınav Yerleri (Kapalı)'}
                  </button>
                  <button
                    onClick={() => setShowDoorEnglishColumn(!showDoorEnglishColumn)}
                    style={{ padding: '0.35rem 0.7rem', background: showDoorEnglishColumn ? '#6b46c1' : '#94a3b8', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold' }}
                  >
                    {showDoorEnglishColumn ? '✓ Kapı: İngilizce + Tik (Açık)' : '+ Kapı: İngilizce + Tik'}
                  </button>
                  <button
                    onClick={() => setShowDoorSecondLangColumn(!showDoorSecondLangColumn)}
                    style={{ padding: '0.35rem 0.7rem', background: showDoorSecondLangColumn ? '#6b46c1' : '#94a3b8', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 'bold' }}
                  >
                    {showDoorSecondLangColumn ? '✓ Kapı: 2. Yab. Dil + Tik (Açık)' : '+ Kapı: 2. Yab. Dil + Tik'}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', marginTop: '1.2rem', gap: '1.2rem' }}>
                <label style={{ fontSize: '0.9rem', cursor: 'pointer', fontWeight: 'bold', color: '#16a34a' }}>
                  <input type="checkbox" checked={showRoomCode} onChange={(e) => setShowRoomCode(e.target.checked)} style={{ marginRight: '0.5rem' }} />
                  Salon Şube Kodunu Göster
                </label>
              </div>

              <div style={{ marginLeft: 'auto' }}>
                <button
                  onClick={handlePrint}
                  style={{ padding: '0.6rem 1.4rem', background: '#1e293b', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.95rem' }}
                >
                  🖨️ A4 Baskı Al (Ctrl+P)
                </button>
              </div>
            </div>

            {/* SEKMELER */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #e2e8f0', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  onClick={() => setActiveTab('attendance')}
                  style={{
                    padding: '0.6rem 1.2rem',
                    border: 'none',
                    background: 'none',
                    borderBottom: activeTab === 'attendance' ? '3px solid #007bff' : 'none',
                    fontWeight: activeTab === 'attendance' ? 'bold' : 'normal',
                    color: activeTab === 'attendance' ? '#007bff' : '#4a5568',
                    cursor: 'pointer'
                  }}
                >
                  🏫 Sınıf / Salon Yoklama Listesi
                </button>
                <button
                  onClick={() => setActiveTab('door')}
                  style={{
                    padding: '0.6rem 1.2rem',
                    border: 'none',
                    background: 'none',
                    borderBottom: activeTab === 'door' ? '3px solid #6b46c1' : 'none',
                    fontWeight: activeTab === 'door' ? 'bold' : 'normal',
                    color: activeTab === 'door' ? '#6b46c1' : '#4a5568',
                    cursor: 'pointer'
                  }}
                >
                  🚪 Kapı Listeleri (Şube Bazlı)
                </button>
                <button
                  onClick={() => setActiveTab('surname')}
                  style={{
                    padding: '0.6rem 1.2rem',
                    border: 'none',
                    background: 'none',
                    borderBottom: activeTab === 'surname' ? '3px solid #007bff' : 'none',
                    fontWeight: activeTab === 'surname' ? 'bold' : 'normal',
                    color: activeTab === 'surname' ? '#007bff' : '#4a5568',
                    cursor: 'pointer'
                  }}
                >
                  🔤 Soyad Sıralı Liste (A-Z)
                </button>
                <button
                  onClick={() => setActiveTab('name')}
                  style={{
                    padding: '0.6rem 1.2rem',
                    border: 'none',
                    background: 'none',
                    borderBottom: activeTab === 'name' ? '3px solid #0284c7' : 'none',
                    fontWeight: activeTab === 'name' ? 'bold' : 'normal',
                    color: activeTab === 'name' ? '#0284c7' : '#4a5568',
                    cursor: 'pointer'
                  }}
                >
                  🔤 İsim Sıralı Liste (A-Z)
                </button>
              </div>

              <div style={{ paddingBottom: '0.5rem' }}>
                {activeTab === 'attendance' && (
                  <button onClick={() => exportToExcel('attendance')} style={{ padding: '0.45rem 1rem', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.85rem' }}>
                    📥 Salon Yoklama Excel İndir
                  </button>
                )}
                {activeTab === 'door' && (
                  <button onClick={() => exportToExcel('door')} style={{ padding: '0.45rem 1rem', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.85rem' }}>
                    📥 Kapı Listeleri Excel İndir
                  </button>
                )}
                {activeTab === 'surname' && (
                  <button onClick={() => exportToExcel('surname')} style={{ padding: '0.45rem 1rem', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.85rem' }}>
                    📥 Soyad Sıralı Excel İndir
                  </button>
                )}
                {activeTab === 'name' && (
                  <button onClick={() => exportToExcel('name')} style={{ padding: '0.45rem 1rem', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.85rem' }}>
                    📥 İsim Sıralı Excel İndir
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {selectedExam && (
        <div className="print-area">
          {/* 1. SALON YOKLAMA LİSTESİ SEKME BÖLÜMÜ */}
          {activeTab === 'attendance' && (
            <div>
              {Object.keys(groupedByRoom).map((roomName) => {
                const students = groupedByRoom[roomName];
                const gradeSummary = getGradeSummary(students);
                const sampleItem = students[0] || {};
                const roomDisplayStr = formatRoomDisplay(sampleItem);

                const defaultHeader = getDefaultHeaderTitle(roomDisplayStr, gradeSummary);
                const currentHeader = customHeaderTitles[roomName] !== undefined ? customHeaderTitles[roomName] : defaultHeader;

                const gradeGroups = {};
                let totalCore = 0;
                let totalExt = 0;
                let roomEaCount = 0;
                let roomSayCount = 0;
                let langTotals = {};
                let roomClassTotals = {};

                students.forEach(st => {
                  const det = getStudentDetails(st);
                  const engLevelUpper = String(det.englishLevel || '').trim().toLocaleUpperCase('tr-TR');
                  if (engLevelUpper.includes('CORE')) totalCore++;
                  if (engLevelUpper.includes('EXT')) totalExt++;

                  if (examCategory === 'akademik_lise') {
                    if (det.track === 'EA') roomEaCount++;
                    if (det.track === 'SAY') roomSayCount++;
                  }

                  const gradeKey = String(det.grade || '').replace('.', '').trim() || 'Diğer';
                  const fullClass = det.grade && det.className ? `${det.grade}-${det.className}` : (det.className || 'Diğer');
                  roomClassTotals[fullClass] = (roomClassTotals[fullClass] || 0) + 1;

                  if (!gradeGroups[gradeKey]) {
                    gradeGroups[gradeKey] = { total: 0, ea: 0, say: 0, classes: {} };
                  }
                  gradeGroups[gradeKey].total += 1;
                  gradeGroups[gradeKey].classes[fullClass] = (gradeGroups[gradeKey].classes[fullClass] || 0) + 1;

                  if (gradeKey === '11' && examCategory === 'akademik_lise') {
                    if (det.track === 'EA') gradeGroups[gradeKey].ea += 1;
                    if (det.track === 'SAY') gradeGroups[gradeKey].say += 1;
                  }

                  const sLang = String(det.secondLanguage || '').trim().toLocaleUpperCase('tr-TR');
                  if (sLang && sLang !== '-' && sLang !== 'YOK' && sLang !== 'BOŞ') {
                    langTotals[sLang] = (langTotals[sLang] || 0) + 1;
                  }
                });

                const sortedGradeKeys = Object.keys(gradeGroups).sort((a, b) => {
                  const numA = parseInt(a, 10);
                  const numB = parseInt(b, 10);
                  if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                  return a.localeCompare(b, 'tr');
                });
                const isMultiGradeRoom = sortedGradeKeys.length > 1;
                const sortedClassNames = Object.keys(roomClassTotals).sort((a, b) =>
                  a.localeCompare(b, 'tr', { numeric: true })
                );
                const showEnglishBreakdown =
                  (examCategory === 'sadece_ingilizce' || examCategory === 'ingilizce_ve_ikinci_dil') &&
                  (totalCore > 0 || totalExt > 0);
                const showSecondLangBreakdown =
                  (examCategory === 'sadece_ikinci_dil' || examCategory === 'ingilizce_ve_ikinci_dil') &&
                  Object.keys(langTotals).length > 0;

                return (
                  <div key={roomName} className="print-card page-break" style={{ background: '#fff', border: '1px solid #cbd5e1', padding: '0.8rem', marginBottom: '1rem', borderRadius: '6px' }}>

                    <div style={{ border: '2px solid #000', padding: '0.5rem', textAlign: 'center', marginBottom: '0.5rem', background: '#fafafa' }}>
                      <input
                        type="text"
                        className="editable-title-input"
                        title="Başlığı değiştirmek için tıklayın ve düzenleyin"
                        value={currentHeader}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomHeaderTitles(prev => ({ ...prev, [roomName]: val }));
                        }}
                        style={{
                          margin: '0 0 0.2rem 0',
                          fontSize: '11pt',
                          fontWeight: 'bold',
                          textAlign: 'center',
                          width: '100%',
                          border: 'none',
                          background: 'transparent',
                          outline: 'none',
                          cursor: 'text',
                          textTransform: 'uppercase'
                        }}
                      />
                      <div style={{ fontSize: '9pt', fontWeight: 'bold', display: 'flex', justifyContent: 'space-around', borderTop: '1px solid #000', paddingTop: '0.3rem', marginTop: '0.3rem' }}>
                        <span>TARİH: {selectedExam.date}</span>
                        <span>{roomDisplayStr.toUpperCase()}</span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', fontSize: '9pt', fontWeight: 'bold' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', width: '60%' }}>
                        <span>GÖZETMEN ADI SOYADI: </span>
                        <input
                          type="text"
                          list={`invigilator-list-${roomName}`}
                          placeholder="Ad Soyad yazın veya seçin..."
                          value={invigilators[roomName] || ''}
                          onChange={(e) => handleInvigilatorChange(roomName, e.target.value)}
                          style={{ border: 'none', borderBottom: '1px solid #000', outline: 'none', fontWeight: 'bold', fontSize: '9pt', flex: 1, padding: '2px' }}
                        />
                        <datalist id={`invigilator-list-${roomName}`}>
                          {savedInvigilatorsList.map((name, idx) => (
                            <option key={idx} value={name} />
                          ))}
                        </datalist>
                      </div>
                      <div>SALON KAPASİTESİ: {students.length} ÖĞRENCİ</div>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ background: '#eee' }}>
                          <th style={{ width: '5%', textAlign: 'center' }}>SIRA</th>
                          <th style={{ width: '10%', textAlign: 'center' }}>ÖĞR. NO</th>
                          {isTcLoaded && (
                            <th style={{ width: '13%', textAlign: 'center' }}>TC KİMLİK NO</th>
                          )}
                          <th>ÖĞRENCİ ADI SOYADI</th>

                          {showCopyColumn && (
                            <th style={{ width: '7%', textAlign: 'center', fontSize: '8pt' }}>KOPYA</th>
                          )}
                          {showPhoneColumn && (
                            <th style={{ width: '8%', textAlign: 'center', fontSize: '8pt' }}>TELEFON/ CİHAZ</th>
                          )}

                          <th style={{ width: '10%', textAlign: 'center' }}>ŞUBE</th>

                          {examCategory === 'akademik_lise' && (
                            <th style={{ width: '9%', textAlign: 'center' }}>ALAN</th>
                          )}

                          {(examCategory === 'sadece_ingilizce' || examCategory === 'ingilizce_ve_ikinci_dil') && (
                            <th style={{ width: '10%', textAlign: 'center' }}>İNGİLİZCE</th>
                          )}

                          {(examCategory === 'sadece_ikinci_dil' || examCategory === 'ingilizce_ve_ikinci_dil') && (
                            <th style={{ width: '12%', textAlign: 'center' }}>2. YABANCI DİL</th>
                          )}

                          <th style={{ width: '12%', textAlign: 'center' }}>YOKLAMA +/-</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.map((st, sIdx) => {
                          const det = getStudentDetails(st);
                          const studentTc = getStudentTc(st, det);
                          const isEa = det.track === 'EA';

                          return (
                            <tr key={st.studentId || st.id || sIdx}>
                              <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{st.seatNumber || st.seat_number || (sIdx + 1)}</td>
                              <td style={{ textAlign: 'center', fontWeight: '600' }}>{det.studentNo}</td>
                              {isTcLoaded && (
                                <td style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: '8.5pt' }}>{studentTc || '-'}</td>
                              )}

                              <td style={{ fontWeight: '500' }}>
                                {det.fullName}
                              </td>

                              {showCopyColumn && (
                                <td style={{ textAlign: 'center', color: '#aaa', fontSize: '8pt' }}>[ &nbsp; ]</td>
                              )}
                              {showPhoneColumn && (
                                <td style={{ textAlign: 'center', color: '#aaa', fontSize: '8pt' }}>[ &nbsp; ]</td>
                              )}

                              <td style={{ textAlign: 'center' }}>{det.grade}-{det.className}</td>

                              {examCategory === 'akademik_lise' && (
                                <td
                                  className={isEa ? 'ea-highlight' : ''}
                                  style={{
                                    textAlign: 'center',
                                    fontWeight: 'bold',
                                    fontSize: '8.5pt',
                                    backgroundColor: isEa ? '#e2e8f0' : 'transparent',
                                    WebkitPrintColorAdjust: 'exact',
                                    printColorAdjust: 'exact'
                                  }}
                                >
                                  {det.track}
                                </td>
                              )}

                              {(examCategory === 'sadece_ingilizce' || examCategory === 'ingilizce_ve_ikinci_dil') && (
                                <td style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '8.5pt' }}>
                                  {det.englishLevel}
                                </td>
                              )}

                              {(examCategory === 'sadece_ikinci_dil' || examCategory === 'ingilizce_ve_ikinci_dil') && (
                                <td style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '8.5pt' }}>
                                  {det.secondLanguage}
                                </td>
                              )}

                              <td style={{ textAlign: 'center', color: '#999' }}>[ &nbsp; &nbsp; &nbsp; &nbsp; ]</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>

                    <div style={{ marginTop: '0.35rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                      {isMultiGradeRoom ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '8pt', fontWeight: 'bold' }}>
                          {sortedGradeKeys.map(gKey => {
                            const gData = gradeGroups[gKey];
                            const gClasses = Object.keys(gData.classes)
                              .sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))
                              .map(cName => `${cName} = ${gData.classes[cName]}`)
                              .join(' | ');

                            const showGrade11Track =
                              gKey === '11' &&
                              examCategory === 'akademik_lise' &&
                              (gData.ea > 0 || gData.say > 0);

                            return (
                              <div
                                key={gKey}
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  gap: '0.35rem',
                                  alignItems: 'center',
                                  border: '1px solid #64748b',
                                  padding: '0.22rem 0.5rem',
                                  borderRadius: '4px',
                                  background: '#f8fafc'
                                }}
                              >
                                <span style={{ background: '#e2e8f0', padding: '0.08rem 0.35rem', borderRadius: '3px' }}>
                                  {gKey} = {gData.total}
                                </span>
                                {gClasses && (
                                  <>
                                    <span style={{ color: '#94a3b8' }}>|</span>
                                    <span style={{ fontWeight: '600', color: '#0f172a' }}>{gClasses}</span>
                                  </>
                                )}
                                {showGrade11Track && (
                                  <>
                                    <span style={{ color: '#94a3b8' }}>|</span>
                                    <span style={{ background: '#dbeafe', color: '#1e3a8a', padding: '0.08rem 0.35rem', borderRadius: '3px' }}>
                                      EA = {gData.ea}, SAY = {gData.say}
                                    </span>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: '0.4rem', fontSize: '8pt', fontWeight: 'bold', flexWrap: 'wrap', alignItems: 'center' }}>
                          {examCategory === 'akademik_lise' && roomEaCount > 0 && roomSayCount > 0 && (
                            <>
                              <div style={{ border: '1px solid #333', padding: '0.2rem 0.5rem', borderRadius: '4px', background: '#e2e8f0' }}>
                                EA = {roomEaCount}
                              </div>
                              <div style={{ border: '1px solid #333', padding: '0.2rem 0.5rem', borderRadius: '4px', background: '#f8fafc' }}>
                                SAY = {roomSayCount}
                              </div>
                              <span style={{ color: '#888', fontWeight: 'normal' }}>|</span>
                            </>
                          )}

                          {sortedClassNames.map(clsName => (
                            <div key={clsName} style={{ border: '1px solid #64748b', padding: '0.2rem 0.5rem', borderRadius: '4px', background: '#f1f5f9' }}>
                              {clsName} = {roomClassTotals[clsName]}
                            </div>
                          ))}
                        </div>
                      )}

                      {(showEnglishBreakdown || showSecondLangBreakdown) && (
                        <div style={{ display: 'flex', gap: '0.4rem', fontSize: '8pt', fontWeight: 'bold', flexWrap: 'wrap', alignItems: 'center' }}>
                          {showEnglishBreakdown && totalCore > 0 && (
                            <div style={{ border: '1px solid #333', padding: '0.2rem 0.5rem', borderRadius: '4px', background: '#e0f2fe' }}>
                              CORE = {totalCore}
                            </div>
                          )}
                          {showEnglishBreakdown && totalExt > 0 && (
                            <div style={{ border: '1px solid #333', padding: '0.2rem 0.5rem', borderRadius: '4px', background: '#f0f9ff' }}>
                              EXT = {totalExt}
                            </div>
                          )}

                          {showEnglishBreakdown && showSecondLangBreakdown && (
                            <span style={{ color: '#888', fontWeight: 'normal' }}>|</span>
                          )}

                          {showSecondLangBreakdown && Object.keys(langTotals).sort().map(lang => (
                            <div key={lang} style={{ border: '1px solid #333', padding: '0.2rem 0.5rem', borderRadius: '4px', background: '#fef3c7' }}>
                              {lang} = {langTotals[lang]}
                            </div>
                          ))}
                        </div>
                      )}

                      <div style={{ border: '1px solid #000', padding: '0.4rem 0.5rem', fontSize: '8.5pt', borderRadius: '4px', background: '#fafafa', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
                          <div><strong>Sınava Katılan:</strong> ....................................................................................................</div>
                          <div><strong>Sınava Katılmayan:</strong> .................................................................................................</div>
                        </div>
                      </div>
                    </div>

                    <div style={{ marginTop: '0.5rem', display: 'flex', justifyContent: 'flex-end' }}>
                      <div style={{ border: '1px solid #000', padding: '0.3rem', textAlign: 'center', width: '160px', borderRadius: '4px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                        <div style={{ fontSize: '8pt', fontWeight: 'bold' }}>GÖZETMEN İMZA</div>
                        <div style={{ height: '15px' }}></div>
                        <div style={{ fontSize: '7pt', color: '#444' }}>Teslim Eden / Teslim Alan</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 2. KAPILAR İÇİN ŞUBE BAZLI LISTE SEKME BÖLÜMÜ */}
          {activeTab === 'door' && (
            <div>
              {Object.keys(groupedByClassroom).sort().map((classKey) => {
                const classStudents = groupedByClassroom[classKey];

                return (
                  <div key={classKey} className="print-card page-break" style={{ background: '#fff', border: '1px solid #cbd5e1', padding: '1.2rem', marginBottom: '2rem', borderRadius: '6px' }}>
                    <div style={{ border: '2px solid #000', padding: '0.6rem', textAlign: 'center', marginBottom: '1rem', background: '#fafafa' }}>
                      <h1 style={{ margin: '0 0 0.3rem 0', fontSize: '13pt', fontWeight: 'bold', textTransform: 'uppercase' }}>
                        {selectedExam.title} - {classKey} ŞUBESİ {showDoorRoomColumn ? 'SINAV YERLERİ' : 'ÖĞRENCİ KONTROL LİSTESİ'}
                      </h1>
                      <div style={{ fontSize: '9.5pt', fontWeight: 'bold', borderTop: '1px solid #000', paddingTop: '0.3rem', marginTop: '0.3rem' }}>
                        TARİH: {selectedExam.date} &nbsp;|&nbsp; {showDoorRoomColumn ? 'ŞUBE ÖĞRENCİ LİSTESİ VE GİDECEĞİ SALONLAR' : 'ŞUBE ÖĞRENCİ BİLGİ KONTROL LİSTESİ'}
                      </div>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ background: '#eee' }}>
                          <th style={{ width: '6%', textAlign: 'center' }}>SIRA</th>
                          <th style={{ width: '12%', textAlign: 'center' }}>ÖĞR. NO</th>
                          {isTcLoaded && (
                            <th style={{ width: '14%', textAlign: 'center' }}>TC KİMLİK NO</th>
                          )}
                          <th>ÖĞRENCİ ADI SOYADI</th>
                          {showDoorEnglishColumn && (
                            <>
                              <th style={{ width: '11%', textAlign: 'center' }}>İNGİLİZCE</th>
                              <th style={{ width: '7%', textAlign: 'center', fontSize: '8pt' }}>KONTROL</th>
                            </>
                          )}
                          {showDoorSecondLangColumn && (
                            <>
                              <th style={{ width: '13%', textAlign: 'center' }}>2. YABANCI DİL</th>
                              <th style={{ width: '7%', textAlign: 'center', fontSize: '8pt' }}>KONTROL</th>
                            </>
                          )}
                          {showDoorRoomColumn && (
                            <th style={{ width: '25%', textAlign: 'center', background: '#e2e8f0' }}>GİDECEĞİ SALON</th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {classStudents.map((st, idx) => (
                          <tr key={st.studentId || st.id || idx}>
                            <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{idx + 1}</td>
                            <td style={{ textAlign: 'center', fontWeight: '600' }}>{st.det.studentNo}</td>
                            {isTcLoaded && (
                              <td style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: '8.5pt' }}>{getStudentTc(st, st.det) || '-'}</td>
                            )}
                            <td style={{ fontWeight: '500' }}>{st.det.fullName}</td>
                            {showDoorEnglishColumn && (
                              <>
                                <td style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '8.5pt' }}>{st.det.englishLevel}</td>
                                <td style={{ textAlign: 'center', color: '#888', fontSize: '8.5pt' }}>[ &nbsp; ]</td>
                              </>
                            )}
                            {showDoorSecondLangColumn && (
                              <>
                                <td style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '8.5pt' }}>{st.det.secondLanguage}</td>
                                <td style={{ textAlign: 'center', color: '#888', fontSize: '8.5pt' }}>[ &nbsp; ]</td>
                              </>
                            )}
                            {showDoorRoomColumn && (
                              <td style={{ textAlign: 'center', fontWeight: 'bold', color: '#1d4ed8', background: '#f8fafc', fontSize: '9.5pt' }}>
                                {st.roomDisplay.toUpperCase()}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </div>
          )}

          {/* 3. SOYAD SIRALI ÖĞRENCİ LİSTESİ (HER SINIF SEVİYESİ AYRI PANO + AYRI YAZDIRMA) */}
          {activeTab === 'surname' && (
            <div>
              <div
                className="no-print"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  alignItems: 'center',
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  padding: '0.7rem 1rem',
                  borderRadius: '6px',
                  marginBottom: '1rem'
                }}
              >
                <span style={{ fontWeight: 'bold', fontSize: '0.85rem', color: '#1e293b' }}>
                  Sınıf Bazlı Ayrı Yazdır:
                </span>
                <button
                  onClick={() => handlePrintGrade('all')}
                  style={{
                    padding: '0.35rem 0.75rem',
                    background: surnamePrintGrade === 'all' ? '#0f172a' : '#475569',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontSize: '0.82rem',
                    fontWeight: 'bold'
                  }}
                >
                  🖨️ Tüm Sınıflar
                </button>
                {surnameGradeGroups.map((grp) => (
                  <button
                    key={grp.gradeKey}
                    onClick={() => handlePrintGrade(grp.gradeKey)}
                    style={{
                      padding: '0.35rem 0.75rem',
                      background: '#2563eb',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      fontSize: '0.82rem',
                      fontWeight: 'bold'
                    }}
                  >
                    🖨️ {grp.gradeLabel} ({grp.students.length})
                  </button>
                ))}
              </div>

              {visibleSurnameGroups.map((grp) => (
                <div key={grp.gradeKey} className="print-card page-break" style={{ background: '#fff', border: '1px solid #cbd5e1', padding: '1.2rem', marginBottom: '2rem', borderRadius: '6px' }}>
                  <div style={{ border: '2px solid #000', padding: '0.6rem', textAlign: 'center', marginBottom: '1rem', background: '#fafafa' }}>
                    <h1 style={{ margin: '0 0 0.3rem 0', fontSize: '13pt', fontWeight: 'bold', textTransform: 'uppercase' }}>
                      {selectedExam.title} - {grp.gradeLabel.toUpperCase()} SOYAD SIRALI ÖĞRENCİ LİSTESİ
                    </h1>
                    <div style={{ fontSize: '9.5pt', fontWeight: 'bold', borderTop: '1px solid #000', paddingTop: '0.3rem', marginTop: '0.3rem' }}>
                      TARİH: {selectedExam.date} &nbsp;|&nbsp; SINIF SEVİYESİ: {grp.gradeLabel} &nbsp;|&nbsp; ÖĞRENCİ SAYISI: {grp.students.length}
                    </div>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: '#eee' }}>
                        <th style={{ width: '6%', textAlign: 'center' }}>SIRA</th>
                        <th>ÖĞRENCİ SOYADI, ADI</th>
                        {isTcLoaded && (
                          <th style={{ width: '15%', textAlign: 'center' }}>TC KİMLİK NO</th>
                        )}
                        <th style={{ width: '14%', textAlign: 'center' }}>SINIF / ŞUBE</th>
                        <th style={{ width: '24%', textAlign: 'center' }}>SINAV SALONU</th>
                        <th style={{ width: '10%', textAlign: 'center' }}>MASA SIRA NO</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grp.students.map((st, idx) => {
                        const det = getStudentDetails(st);
                        const roomDisplay = formatRoomDisplay(st);

                        return (
                          <tr key={st.studentId || st.id || idx}>
                            <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{idx + 1}</td>
                            <td style={{ fontWeight: 'bold' }}>{det.surnameFirstFormat}</td>
                            {isTcLoaded && (
                              <td style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: '8.5pt' }}>{getStudentTc(st, det) || '-'}</td>
                            )}
                            <td style={{ textAlign: 'center' }}>{det.grade}-{det.className}</td>
                            <td style={{ textAlign: 'center', fontWeight: '500' }}>{roomDisplay}</td>
                            <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{st.seatNumber || st.seat_number || '-'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}

          {/* 4. İSİM SIRALI ÖĞRENCİ LİSTESİ (HER SINIF SEVİYESİ AYRI PANO) */}
          {activeTab === 'name' && (
            <div>
              {nameGradeGroups.map((grp) => (
                <div key={grp.gradeKey} className="print-card page-break" style={{ background: '#fff', border: '1px solid #cbd5e1', padding: '1.2rem', marginBottom: '2rem', borderRadius: '6px' }}>
                  <div style={{ border: '2px solid #000', padding: '0.6rem', textAlign: 'center', marginBottom: '1rem', background: '#fafafa' }}>
                    <h1 style={{ margin: '0 0 0.3rem 0', fontSize: '13pt', fontWeight: 'bold', textTransform: 'uppercase' }}>
                      {selectedExam.title} - {grp.gradeLabel.toUpperCase()} İSİM SIRALI ÖĞRENCİ LİSTESİ
                    </h1>
                    <div style={{ fontSize: '9.5pt', fontWeight: 'bold', borderTop: '1px solid #000', paddingTop: '0.3rem', marginTop: '0.3rem' }}>
                      TARİH: {selectedExam.date} &nbsp;|&nbsp; SINIF SEVİYESİ: {grp.gradeLabel} &nbsp;|&nbsp; ÖĞRENCİ SAYISI: {grp.students.length}
                    </div>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ background: '#eee' }}>
                        <th style={{ width: '6%', textAlign: 'center' }}>SIRA</th>
                        <th>ÖĞRENCİ ADI SOYADI</th>
                        {isTcLoaded && (
                          <th style={{ width: '15%', textAlign: 'center' }}>TC KİMLİK NO</th>
                        )}
                        <th style={{ width: '14%', textAlign: 'center' }}>SINIF / ŞUBE</th>
                        <th style={{ width: '24%', textAlign: 'center' }}>SINAV SALONU</th>
                        <th style={{ width: '10%', textAlign: 'center' }}>MASA SIRA NO</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grp.students.map((st, idx) => {
                        const det = getStudentDetails(st);
                        const roomDisplay = formatRoomDisplay(st);

                        return (
                          <tr key={st.studentId || st.id || idx}>
                            <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{idx + 1}</td>
                            <td style={{ fontWeight: 'bold' }}>{det.nameFirstFormat}</td>
                            {isTcLoaded && (
                              <td style={{ textAlign: 'center', fontFamily: 'monospace', fontSize: '8.5pt' }}>{getStudentTc(st, det) || '-'}</td>
                            )}
                            <td style={{ textAlign: 'center' }}>{det.grade}-{det.className}</td>
                            <td style={{ textAlign: 'center', fontWeight: '500' }}>{roomDisplay}</td>
                            <td style={{ textAlign: 'center', fontWeight: 'bold' }}>{st.seatNumber || st.seat_number || '-'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ExamAttendanceLists;
