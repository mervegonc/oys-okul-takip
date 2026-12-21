import React, { useState, useEffect } from 'react';
import { supabase } from '../supabase';
import { FaCalendarAlt, FaPrint, FaFileExcel } from 'react-icons/fa';
import * as XLSX from 'xlsx';

const OpticsCollection = () => {
  const [exams, setExams] = useState([]);
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));
  const [rawDailyRecords, setRawDailyRecords] = useState([]);
  const [examDetailsData, setExamDetailsData] = useState([]);
  const [examSummaryData, setExamSummaryData] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [studentMap, setStudentMap] = useState({});
  const [loading, setLoading] = useState(false);
  const [showInvigilators, setShowInvigilators] = useState(true);

  // Sınıf seviyesine göre EA/SAY kırılım butonları
  const [availableGrades, setAvailableGrades] = useState([]);
  const [gradeBreakdownMap, setGradeBreakdownMap] = useState({});

  const compareNumericGrade = (a, b) => {
    const numA = Number(String(a).replace(/\D/g, ''));
    const numB = Number(String(b).replace(/\D/g, ''));
    if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
      return numA - numB;
    }
    return String(a).localeCompare(String(b), 'tr', { numeric: true });
  };

  const compareNaturalTr = (a, b) => {
    return String(a || '').localeCompare(String(b || ''), 'tr', {
      numeric: true,
      sensitivity: 'base'
    });
  };

  const normalizeKey = (val) => {
    return String(val || '')
      .trim()
      .toLocaleLowerCase('tr-TR')
      .replace(/\s+/g, ' ');
  };

  const buildStudentLookupMap = (studentData) => {
    const map = {};
    (studentData || []).forEach(st => {
      if (st.id) map[String(st.id).trim()] = st;
      if (st.student_id) map[String(st.student_id).trim()] = st;
      if (st.tc_no) map[String(st.tc_no).trim()] = st;
      if (st.tc) map[String(st.tc).trim()] = st;
      if (st.student_no) map[String(st.student_no).trim()] = st;
      if (st.school_number) map[String(st.school_number).trim()] = st;
      if (st.no) map[String(st.no).trim()] = st;

      const fName = String(st.first_name || st.firstName || st.ad || '').trim().toLowerCase();
      const lName = String(st.last_name || st.lastName || st.soyad || '').trim().toLowerCase();
      if (fName && lName) {
        map[`name:${fName} ${lName}`] = st;
      }
    });
    return map;
  };

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    loadDailyExamRecords();
  }, [selectedDate, exams, rooms]);

  useEffect(() => {
    buildTablesFromRecords();
  }, [rawDailyRecords, gradeBreakdownMap]);

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      const [{ data: examData }, { data: roomData }, { data: studentData }] = await Promise.all([
        supabase.from('exams').select('*').order('date', { ascending: true }),
        supabase.from('rooms').select('*'),
        supabase.from('students').select('*')
      ]);

      setExams(examData || []);
      setRooms(roomData || []);
      setStudentMap(buildStudentLookupMap(studentData));
    } catch (err) {
      console.error('Veriler yüklenirken hata:', err);
    } finally {
      setLoading(false);
    }
  };

  const resolveRoomInfo = (rawRoomId) => {
    const rawStr = String(rawRoomId || '').trim();
    const rawNorm = normalizeKey(rawStr);

    const foundRoom = (rooms || []).find(r => {
      const idNorm = normalizeKey(r.id);
      const nameNorm = normalizeKey(r.name);
      return (rawNorm && (idNorm === rawNorm || nameNorm === rawNorm));
    });

    if (foundRoom) {
      return {
        roomId: String(foundRoom.id),
        roomName: String(foundRoom.name || rawStr || 'Tanımsız Salon').trim()
      };
    }

    return {
      roomId: rawStr,
      roomName: rawStr || 'Tanımsız Salon'
    };
  };

  const formatTrack = (track) => {
    if (!track) return '';
    const tr = String(track).trim().toLowerCase();
    if (tr.includes('say')) return 'SAY';
    if (tr.includes('eş') || tr.includes('es') || tr.includes('ea')) return 'EA';
    if (tr.includes('söz') || tr.includes('soz')) return 'SÖZ';
    if (tr.includes('dil')) return 'DİL';
    return String(track).toUpperCase();
  };

  const formatSecondLangShort = (rawLang) => {
    if (!rawLang) return '';
    const cleaned = String(rawLang).trim();
    if (!cleaned || cleaned === '-' || cleaned.toUpperCase() === 'YOK' || cleaned.toLowerCase() === 'belirtilmedi') {
      return '';
    }
    const lower = cleaned.toLocaleLowerCase('tr-TR');
    if (lower.startsWith('alm')) return 'ALM';
    if (lower.startsWith('isp') || lower.startsWith('İsp'.toLowerCase())) return 'İSP';
    if (lower.startsWith('fra')) return 'FRA';
    if (lower.startsWith('rus')) return 'RUS';
    if (lower.startsWith('ita')) return 'İTA';
    if (lower.startsWith('çin') || lower.startsWith('cin')) return 'ÇİN';
    return cleaned.slice(0, 3).toLocaleUpperCase('tr-TR');
  };

  const formatEnglishLevelShort = (rawEng) => {
    if (!rawEng) return '';
    const cleaned = String(rawEng).trim();
    if (!cleaned || cleaned === '-' || cleaned.toUpperCase() === 'YOK' || cleaned.toLowerCase() === 'belirtilmedi') {
      return '';
    }
    const upper = cleaned.toLocaleUpperCase('tr-TR');
    if (upper.includes('EXT')) return 'EXT';
    if (upper.includes('CORE')) return 'CORE';
    return upper;
  };

  const isForeignLangExam = (exam) => {
    const t = String(exam?.type || exam?.exam_type || '').trim().toLowerCase();
    return t === 'foreign_lang' || t.includes('foreign_lang') || t.includes('dil') || t.includes('yabancı');
  };

  const isTrackEligibleGrade = (gradeStr) => {
    const num = Number(String(gradeStr || '').replace(/\D/g, ''));
    return num === 11 || num === 12;
  };

  const isGradeBreakdownEnabled = (gradeStr, visibilityMap = gradeBreakdownMap) => {
    if (!gradeStr) return false;
    if (visibilityMap[gradeStr] !== undefined) return visibilityMap[gradeStr];
    return isTrackEligibleGrade(gradeStr);
  };

  const pickNonEmpty = (...vals) => {
    for (const v of vals) {
      if (v !== undefined && v !== null) {
        const s = String(v).trim();
        if (s !== '' && s !== '-') return s;
      }
    }
    return '';
  };

  const getStudentDetails = (st, activeMap = studentMap) => {
    const rawId = String(st.studentId || st.student_id || st.id || '').trim();
    const rawTc = String(st.tc || st.tc_no || st.tcNo || '').trim();
    const rawNo = String(st.no || st.student_no || st.studentNo || st.school_number || '').trim();
    const fName = String(st.firstName || st.first_name || st.ad || '').trim().toLowerCase();
    const lName = String(st.lastName || st.last_name || st.soyad || '').trim().toLowerCase();
    const fullNameKey = String(st.studentName || st.student_name || `${fName} ${lName}`).trim().toLowerCase();

    const dbSt =
      activeMap[rawId] ||
      activeMap[rawTc] ||
      activeMap[rawNo] ||
      activeMap[`name:${fullNameKey}`] ||
      {};

    const grade = pickNonEmpty(dbSt.grade, dbSt.sinif, st.grade, st.sinif);
    const rawField = pickNonEmpty(dbSt.field, dbSt.alan, dbSt.track, dbSt.department, st.field, st.alan, st.track, st.department);

    const rawSecondLang = pickNonEmpty(
      dbSt.second_lang,
      dbSt.second_language,
      dbSt.ikinci_yabanci_dil,
      dbSt.ikinci_dil,
      dbSt.yabanci_dil,
      st.second_language,
      st.secondLanguage
    );

    const rawEnglishLevel = pickNonEmpty(
      dbSt.english_level,
      dbSt.ingilizce_seviye,
      dbSt.ing_seviye,
      st.english_level,
      st.englishLevel
    );

    return {
      grade: String(grade).replace('.', '').trim(),
      track: formatTrack(rawField),
      secondLang: formatSecondLangShort(rawSecondLang),
      englishLevel: formatEnglishLevelShort(rawEnglishLevel)
    };
  };

  const buildLanguageBreakdownText = (totalCount, secondLangCounts, englishLevelCounts) => {
    const langOrder = ['ALM', 'İSP', 'FRA', 'RUS', 'İTA'];
    const sortedLangKeys = Object.keys(secondLangCounts).sort((a, b) => {
      const idxA = langOrder.indexOf(a);
      const idxB = langOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return compareNaturalTr(a, b);
    });

    const engOrder = ['CORE', 'EXT'];
    const sortedEngKeys = Object.keys(englishLevelCounts).sort((a, b) => {
      const idxA = engOrder.indexOf(a);
      const idxB = engOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return compareNaturalTr(a, b);
    });

    const langParts = sortedLangKeys.map(k => `${secondLangCounts[k]} ${k}`);
    const engParts = sortedEngKeys.map(k => `${englishLevelCounts[k]} ${k}`);
    const sections = [...langParts, ...engParts];

    if (sections.length === 0) return `${totalCount}`;
    return `${totalCount} [${sections.join(', ')}]`;
  };

  const formatGradeTrackSuffix = (gradeTracksMap, visibilityMap = gradeBreakdownMap) => {
    if (!gradeTracksMap) return '';
    const grades = Object.keys(gradeTracksMap).sort(compareNumericGrade);
    const parts = [];

    grades.forEach(g => {
      if (!isTrackEligibleGrade(g)) return;
      if (!isGradeBreakdownEnabled(g, visibilityMap)) return;
      const t = gradeTracksMap[g];
      const items = [];
      if (t.ea > 0) items.push(`${t.ea} EA`);
      if (t.say > 0) items.push(`${t.say} SAY`);
      if (items.length > 0) {
        parts.push(`${g}: ${items.join(', ')}`);
      }
    });

    return parts.length > 0 ? `[${parts.join(' | ')}]` : '';
  };

  const resolveRoomInvigilator = (invMapForExam, roomName, roomId, rawRoomId) => {
    if (!invMapForExam) return '-';
    const candidates = [
      normalizeKey(roomName),
      normalizeKey(roomId),
      normalizeKey(rawRoomId)
    ].filter(Boolean);

    for (const key of candidates) {
      if (invMapForExam[key]) return invMapForExam[key];
    }
    return '-';
  };

  const loadDailyExamRecords = async () => {
    if (!selectedDate) {
      setRawDailyRecords([]);
      setAvailableGrades([]);
      return;
    }

    setLoading(true);
    try {
      const targetExams = exams.filter(ex => {
        if (!ex.date) return false;
        return ex.date.slice(0, 10) === selectedDate;
      });

      if (targetExams.length === 0) {
        setRawDailyRecords([]);
        setAvailableGrades([]);
        setLoading(false);
        return;
      }

      const examIds = targetExams.map(e => e.id);
      const [{ data: plansData }, { data: freshStudentsData }, { data: invigilatorRows }] = await Promise.all([
        supabase.from('seating_plans').select('*').in('exam_id', examIds),
        supabase.from('students').select('*'),
        supabase.from('exam_invigilators').select('*').in('exam_id', examIds)
      ]);

      const freshMap = freshStudentsData && freshStudentsData.length > 0
        ? buildStudentLookupMap(freshStudentsData)
        : studentMap;

      if (freshStudentsData && freshStudentsData.length > 0) {
        setStudentMap(freshMap);
      }

      const invigilatorsByExam = {};
      (invigilatorRows || []).forEach(row => {
        const exKey = String(row.exam_id);
        if (!invigilatorsByExam[exKey]) invigilatorsByExam[exKey] = {};
        const rKey = normalizeKey(row.room_name);
        const incoming = String(row.invigilator_name || '').trim();
        if (!rKey || !incoming) return;

        // Eğer room_name UUID ise bağlı salonun adını da anahtar olarak ekle
        const resolved = resolveRoomInfo(row.room_name);
        const keys = new Set([rKey, normalizeKey(resolved.roomName), normalizeKey(resolved.roomId)]);

        keys.forEach(k => {
          if (!k) return;
          const existing = invigilatorsByExam[exKey][k];
          if (!existing) {
            invigilatorsByExam[exKey][k] = incoming;
          } else if (!existing.includes(incoming)) {
            invigilatorsByExam[exKey][k] = `${existing}, ${incoming}`;
          }
        });
      });

      const records = [];
      const foundGradesSet = new Set();

      targetExams.forEach(exam => {
        const plan = plansData?.find(p => String(p.exam_id) === String(exam.id));
        if (!plan) return;

        let assignments = [];
        if (typeof plan.assignments === 'string') {
          try { assignments = JSON.parse(plan.assignments); } catch (e) {}
        } else if (Array.isArray(plan.assignments)) {
          assignments = plan.assignments;
        }

        const isLangExam = isForeignLangExam(exam);
        const roomGroups = {};
        const examGradesSet = new Set();
        const examGradeTotals = {};
        const examGradeTracks = {};

        assignments.forEach(st => {
          const det = getStudentDetails(st, freshMap);
          if (det.grade) {
            foundGradesSet.add(det.grade);
            examGradesSet.add(det.grade);
            examGradeTotals[det.grade] = (examGradeTotals[det.grade] || 0) + 1;
            if (!isLangExam && isTrackEligibleGrade(det.grade)) {
              if (!examGradeTracks[det.grade]) examGradeTracks[det.grade] = { ea: 0, say: 0 };
              if (det.track === 'EA') examGradeTracks[det.grade].ea += 1;
              if (det.track === 'SAY') examGradeTracks[det.grade].say += 1;
            }
          }

          const rawRoomId = st.roomId || st.room_id || st.salon_id || st.roomName || st.room_name || st.salon;
          const { roomId, roomName } = resolveRoomInfo(rawRoomId);
          const groupKey = normalizeKey(roomId || roomName) || 'tanimsiz';

          if (!roomGroups[groupKey]) {
            roomGroups[groupKey] = { roomId, roomName, rawRoomId, students: [] };
          }
          roomGroups[groupKey].students.push(st);
        });

        const sortedExamGrades = Array.from(examGradesSet).sort(compareNumericGrade);
        const isMultiGradeExam = sortedExamGrades.length > 1;
        const sortedGroupKeys = Object.keys(roomGroups).sort((a, b) =>
          compareNaturalTr(roomGroups[a].roomName, roomGroups[b].roomName)
        );
        const examInvMap = invigilatorsByExam[String(exam.id)] || {};

        const roomEntries = sortedGroupKeys.map(groupKey => {
          const { roomId, roomName, rawRoomId, students: roomStudents } = roomGroups[groupKey];
          const gradesSet = new Set();
          const gradeCounts = {};
          const gradeTracks = {};
          const secondLangCounts = {};
          const englishLevelCounts = {};

          roomStudents.forEach(st => {
            const det = getStudentDetails(st, freshMap);
            if (det.grade) {
              gradesSet.add(det.grade);
              gradeCounts[det.grade] = (gradeCounts[det.grade] || 0) + 1;
              if (!isLangExam && isTrackEligibleGrade(det.grade)) {
                if (!gradeTracks[det.grade]) gradeTracks[det.grade] = { ea: 0, say: 0 };
                if (det.track === 'EA') gradeTracks[det.grade].ea += 1;
                if (det.track === 'SAY') gradeTracks[det.grade].say += 1;
              }
            }

            if (isLangExam) {
              if (det.secondLang) {
                secondLangCounts[det.secondLang] = (secondLangCounts[det.secondLang] || 0) + 1;
              }
              if (det.englishLevel) {
                englishLevelCounts[det.englishLevel] = (englishLevelCounts[det.englishLevel] || 0) + 1;
              }
            }
          });

          const sortedRoomGrades = Array.from(gradesSet).sort(compareNumericGrade);
          const gradeLevelStr = sortedRoomGrades.length > 0 ? `${sortedRoomGrades.join('-')}. Sınıf` : 'Lise';
          const invigilatorName = resolveRoomInvigilator(examInvMap, roomName, roomId, rawRoomId);

          return {
            roomName: roomName.toUpperCase(),
            invigilatorName,
            rawTotal: roomStudents.length,
            grades: sortedRoomGrades,
            gradeCounts,
            gradeTracks,
            gradeLevelStr,
            secondLangCounts,
            englishLevelCounts
          };
        });

        records.push({
          examId: exam.id,
          examTitle: exam.title || 'İsimsiz Sınav',
          isLanguageExam: isLangExam,
          isMultiGradeExam,
          examGrades: sortedExamGrades,
          examGradeTotals,
          examGradeTracks,
          roomEntries
        });
      });

      const sortedAvailableGrades = Array.from(foundGradesSet).sort(compareNumericGrade);
      setAvailableGrades(sortedAvailableGrades);
      setGradeBreakdownMap(prev => {
        const next = { ...prev };
        sortedAvailableGrades.forEach(g => {
          if (next[g] === undefined) next[g] = isTrackEligibleGrade(g);
        });
        return next;
      });
      setRawDailyRecords(records);
    } catch (err) {
      console.error('Optik liste işlenirken hata:', err);
    } finally {
      setLoading(false);
    }
  };

  const buildTablesFromRecords = () => {
    if (!rawDailyRecords || rawDailyRecords.length === 0) {
      setExamDetailsData([]);
      setExamSummaryData([]);
      return;
    }

    const tableRows = [];
    const summaryRows = [];

    rawDailyRecords.forEach(record => {
      let examTotalStudents = 0;
      const examSecondLangTotals = {};
      const examEnglishLevelTotals = {};

      record.roomEntries.forEach(room => {
        examTotalStudents += room.rawTotal;
        let populationDisplay = `${room.rawTotal}`;

        if (record.isLanguageExam) {
          Object.keys(room.secondLangCounts).forEach(k => {
            examSecondLangTotals[k] = (examSecondLangTotals[k] || 0) + room.secondLangCounts[k];
          });
          Object.keys(room.englishLevelCounts).forEach(k => {
            examEnglishLevelTotals[k] = (examEnglishLevelTotals[k] || 0) + room.englishLevelCounts[k];
          });
          populationDisplay = buildLanguageBreakdownText(
            room.rawTotal,
            room.secondLangCounts,
            room.englishLevelCounts
          );
        } else if (record.isMultiGradeExam) {
          const gradeSideBySide = room.grades
            .map(g => `${g}: ${room.gradeCounts[g] || 0}`)
            .join(' | ');
          const eaSaySuffix = formatGradeTrackSuffix(room.gradeTracks);
          populationDisplay = `${gradeSideBySide}${eaSaySuffix ? ` ${eaSaySuffix}` : ''}`;
        } else {
          const eaSaySuffix = formatGradeTrackSuffix(room.gradeTracks);
          populationDisplay = `${room.rawTotal}${eaSaySuffix ? ` ${eaSaySuffix}` : ''}`;
        }

        tableRows.push({
          examTitle: record.examTitle,
          gradeLevel: room.gradeLevelStr,
          roomName: room.roomName,
          invigilatorName: room.invigilatorName || '-',
          totalStudents: populationDisplay,
          rawTotal: room.rawTotal,
          isLanguageExam: record.isLanguageExam
        });
      });

      const examGradeStr = record.examGrades.length > 0
        ? `${record.examGrades.join('-')}. Sınıf`
        : 'Lise';

      if (record.isLanguageExam) {
        summaryRows.push({
          examTitle: record.examTitle,
          gradeLevel: examGradeStr,
          totalStudents: buildLanguageBreakdownText(
            examTotalStudents,
            examSecondLangTotals,
            examEnglishLevelTotals
          )
        });
      } else if (record.isMultiGradeExam) {
        record.examGrades.forEach(g => {
          const gradeTotal = record.examGradeTotals[g] || 0;
          const trackSuffix = formatGradeTrackSuffix(
            record.examGradeTracks[g] ? { [g]: record.examGradeTracks[g] } : null
          );
          summaryRows.push({
            examTitle: record.examTitle,
            gradeLevel: `${g}. Sınıf`,
            totalStudents: `${gradeTotal}${trackSuffix ? ` ${trackSuffix}` : ''}`
          });
        });
      } else {
        const trackSuffix = formatGradeTrackSuffix(record.examGradeTracks);
        summaryRows.push({
          examTitle: record.examTitle,
          gradeLevel: examGradeStr,
          totalStudents: `${examTotalStudents}${trackSuffix ? ` ${trackSuffix}` : ''}`
        });
      }
    });

    setExamDetailsData(tableRows);
    setExamSummaryData(summaryRows);
  };

  const toggleGradeBreakdown = (gradeStr) => {
    setGradeBreakdownMap(prev => ({
      ...prev,
      [gradeStr]: !isGradeBreakdownEnabled(gradeStr, prev)
    }));
  };

  const handlePrint = () => {
    window.print();
  };

  const exportToExcel = () => {
    if (examDetailsData.length === 0) return;
    const excelData = examDetailsData.map((item, idx) => {
      const row = {
        'Sıra': idx + 1,
        'Sınav İsmi': item.examTitle,
        'Sınıf Seviyesi': item.gradeLevel,
        'Salon Numarası': item.roomName
      };
      if (showInvigilators) {
        row['Gözetmen'] = item.invigilatorName;
      }
      row['Mevcut Öğrenci'] = item.totalStudents;
      row['Gelen Sayısı'] = '';
      row['Gelemeyen Sayısı'] = '';
      row['Kontrol (✓)'] = '';
      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Optics Collection');
    XLSX.writeFile(workbook, `Optics_Collection_${selectedDate}.xlsx`);
  };

  return (
    <div style={{ padding: '1rem', maxWidth: '1200px', margin: '0 auto', fontFamily: 'Segoe UI, sans-serif' }}>

      <style>{`
        @media print {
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
            max-width: 100% !important;
            margin: 0 !important;
            padding: 8mm !important;
            box-sizing: border-box !important;
          }
          @page {
            size: A4 portrait;
            margin: 5mm;
          }
          .no-print {
            display: none !important;
          }
          table {
            width: 100% !important;
            border-collapse: collapse !important;
            table-layout: fixed !important;
          }
          th, td {
            border: 1px solid #000 !important;
            padding: 4px 5px !important;
            font-size: 7.8pt !important;
            color: #000 !important;
            overflow: hidden;
            word-break: break-word;
            white-space: normal !important;
          }
          th {
            background-color: #e2e8f0 !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
        }
      `}</style>

      <div className="no-print" style={{ background: '#fff', padding: '1.2rem', borderRadius: '8px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)', marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <h2 style={{ margin: 0, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              📊 Optics Collection & Attendance Sheet
            </h2>
            <p style={{ margin: '0.3rem 0 0 0', color: '#64748b', fontSize: '0.9rem' }}>
              Seçilen güne ait tüm sınav salonlarını listeleyin, salon gözetmenlerini ve sınıf kırılımlarını yönetin, tek sayfada çıktı alın.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '0.8rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#f8fafc', padding: '0.4rem 0.8rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
              <FaCalendarAlt style={{ color: '#2563eb' }} />
              <label style={{ fontSize: '0.88rem', fontWeight: 'bold' }}>Sınav Tarihi:</label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                style={{ border: 'none', background: 'transparent', fontWeight: 'bold', outline: 'none', cursor: 'pointer' }}
              />
            </div>

            <button
              type="button"
              onClick={() => setShowInvigilators(prev => !prev)}
              style={{
                padding: '0.55rem 0.95rem',
                background: showInvigilators ? '#0f766e' : '#94a3b8',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                fontWeight: 'bold',
                cursor: 'pointer',
                fontSize: '0.88rem'
              }}
            >
              {showInvigilators ? '✓ Gözetmenler Göster' : '✕ Gözetmenler Gizli'}
            </button>

            <button
              type="button"
              onClick={exportToExcel}
              style={{ padding: '0.55rem 1rem', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.9rem' }}
            >
              <FaFileExcel /> Excel İndir
            </button>

            <button
              type="button"
              onClick={handlePrint}
              style={{ padding: '0.55rem 1.2rem', background: '#1e293b', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.9rem' }}
            >
              <FaPrint /> Tek Sayfa A4 Yazdır
            </button>
          </div>
        </div>

        {availableGrades.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', paddingTop: '0.6rem', borderTop: '1px solid #e2e8f0' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: '#334155', marginRight: '0.2rem' }}>
              Sınıf Kırılım Detayı (EA/SAY):
            </span>
            {availableGrades.map(gradeStr => {
              const isEnabled = isGradeBreakdownEnabled(gradeStr);
              const eligible = isTrackEligibleGrade(gradeStr);
              return (
                <button
                  key={gradeStr}
                  type="button"
                  onClick={() => toggleGradeBreakdown(gradeStr)}
                  style={{
                    padding: '0.35rem 0.75rem',
                    background: isEnabled ? '#4f46e5' : '#94a3b8',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '5px',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    fontSize: '0.82rem',
                    opacity: eligible ? 1 : 0.75
                  }}
                  title={eligible ? 'EA/SAY kırılımını aç/kapat' : 'Bu sınıf seviyesinde EA/SAY ayrımı yok'}
                >
                  {isEnabled ? `✓ ${gradeStr}. Sınıf EA/SAY` : `✕ ${gradeStr}. Sınıf EA/SAY`}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="print-area" style={{ background: '#fff', padding: '1.2rem', borderRadius: '8px', border: '1px solid #cbd5e1' }}>

        <div style={{ border: '2px solid #000', padding: '0.6rem', textAlign: 'center', marginBottom: '1rem', background: '#fafafa' }}>
          <h2 style={{ margin: '0 0 0.2rem 0', fontSize: '12pt', fontWeight: 'bold', textTransform: 'uppercase' }}>
            OPTICS COLLECTION & ATTENDANCE SHEET
          </h2>
          <div style={{ fontSize: '9pt', fontWeight: 'bold', borderTop: '1px solid #000', paddingTop: '0.2rem', marginTop: '0.2rem', display: 'flex', justifyContent: 'space-around' }}>
            <span>TARİH: {selectedDate ? new Date(selectedDate).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '-'}</span>
            <span>TOPLAM SALON/OTURUM: {examDetailsData.length}</span>
          </div>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '3rem', color: '#64748b' }}>Veriler yükleniyor...</div>
        ) : examDetailsData.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '3rem', color: '#dc2626', fontWeight: 'bold' }}>
            Seçilen tarihte ({selectedDate}) planlanmış sınav oturumu bulunamadı.
          </div>
        ) : (
          <>
            {/* Salon Bazlı Detay Tablosu */}
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '8.5pt', marginBottom: '1rem', tableLayout: 'fixed' }}>
              <thead>
                <tr style={{ background: '#f1f1f1' }}>
                  <th style={{ width: '5%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Sıra</th>
                  <th style={{ width: showInvigilators ? '18%' : '21%', border: '1px solid #cbd5e1', padding: '6px' }}>Sınav İsmi</th>
                  <th style={{ width: '9%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Sınıf</th>
                  <th style={{ width: '11%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Salon</th>
                  {showInvigilators && (
                    <th style={{ width: '14%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Gözetmen</th>
                  )}
                  <th style={{ width: showInvigilators ? '22%' : '32%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Mevcut</th>
                  <th style={{ width: '7%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Gelen</th>
                  <th style={{ width: '7%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Gelm.</th>
                  <th style={{ width: '7%', border: '1px solid #cbd5e1', padding: '6px', textAlign: 'center' }}>Optik</th>
                </tr>
              </thead>
              <tbody>
                {examDetailsData.map((item, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid #cbd5e1' }}>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: 'bold' }}>
                      {idx + 1}
                    </td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.examTitle}
                    </td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      {item.gradeLevel}
                    </td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: 'bold', color: '#1d4ed8', whiteSpace: 'nowrap' }}>
                      {item.roomName}
                    </td>
                    {showInvigilators && (
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: '600', color: '#0f766e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.invigilatorName}
                      </td>
                    )}
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: 'bold', color: item.isLanguageExam ? '#065f46' : 'inherit' }}>
                      {item.totalStudents}
                    </td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', backgroundColor: '#fff' }}>
                      &nbsp;
                    </td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', backgroundColor: '#fff' }}>
                      &nbsp;
                    </td>
                    <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      [ &nbsp; ]
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Sınav Bazlı Genel Toplam / Sınıf Kırılım Kutusu */}
            <div style={{ marginTop: '1rem' }}>
              <h4 style={{ margin: '0 0 0.4rem 0', fontSize: '10pt', fontWeight: 'bold', textTransform: 'uppercase' }}>
                📋 Sınav Bazlı Genel Toplam Kutusu
              </h4>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '8.5pt', tableLayout: 'fixed' }}>
                <thead>
                  <tr style={{ background: '#e2e8f0' }}>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', width: '30%' }}>Sınav Adı</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', width: '16%', textAlign: 'center' }}>Sınıf Seviyesi</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', width: '32%', textAlign: 'center' }}>Toplam</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', width: '11%', textAlign: 'center' }}>Gelen</th>
                    <th style={{ border: '1px solid #cbd5e1', padding: '6px', width: '11%', textAlign: 'center' }}>Gelemeyen</th>
                  </tr>
                </thead>
                <tbody>
                  {examSummaryData.map((sumItem, sIdx) => (
                    <tr key={sIdx} style={{ borderBottom: '1px solid #cbd5e1' }}>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', fontWeight: 'bold', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {sumItem.examTitle}
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {sumItem.gradeLevel}
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', fontWeight: 'bold', color: '#0369a1' }}>
                        {sumItem.totalStudents}
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', backgroundColor: '#fff' }}>
                        &nbsp;
                      </td>
                      <td style={{ border: '1px solid #cbd5e1', padding: '5px 6px', textAlign: 'center', backgroundColor: '#fff' }}>
                        &nbsp;
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'space-between', fontSize: '8.5pt', fontWeight: 'bold' }}>
          <div style={{ borderTop: '1px solid #000', paddingTop: '0.3rem', width: '180px', textAlign: 'center' }}>
            Teslim Alan (Optik Sorumlusu)
          </div>
          <div style={{ borderTop: '1px solid #000', paddingTop: '0.3rem', width: '180px', textAlign: 'center' }}>
            Kontrol Eden / Onaylayan
          </div>
        </div>

      </div>
    </div>
  );
};

export default OpticsCollection;
