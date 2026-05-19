import { useState, useMemo, useEffect, useCallback, useRef, type FormEvent, type ReactNode } from 'react';
import { 
  Car, 
  Bike, 
  LogIn, 
  LogOut, 
  Wallet, 
  Clock, 
  History, 
  Search,
  Plus,
  LayoutDashboard,
  Settings,
  CircleCheck,
  Printer,
  ChevronRight,
  Camera,
  RotateCcw,
  Loader2,
  Scan,
  Cpu,
  Zap,
  Wifi,
  WifiOff,
  Activity
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Cell
} from 'recharts';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import Webcam from 'react-webcam';
import { GoogleGenAI, Type } from "@google/genai";

import { ParkingRecord, VehicleType, ParkingStats } from './types.ts';
import { cn, formatDuration, formatCurrency } from './lib/utils.ts';

// Initialize Gemini
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Pricing Constants
const RATES = {
  mobil: { initial: 5000, perHour: 5000 },
  motor: { initial: 3000, perHour: 3000 },
};

export default function App() {
  const [records, setRecords] = useState<ParkingRecord[]>([]);
  const [plateInput, setPlateInput] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('mobil');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentTime, setCurrentTime] = useState(new Date());
  const [activeView, setActiveView] = useState<'dashboard' | 'history' | 'revenue' | 'settings'>('dashboard');
  const [parkingRates, setParkingRates] = useState(RATES);
  const [aiFeedback, setAiFeedback] = useState<{ type: VehicleType | null, plate: string | null }>({ type: null, plate: null });
  const [activePrintRecord, setActivePrintRecord] = useState<ParkingRecord | null>(null);
  const [printType, setPrintType] = useState<'ticket' | 'receipt' | null>(null);
  const [isGateOpening, setIsGateOpening] = useState(false);
  
  // Scanning State
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const webcamRef = useRef<Webcam>(null);

  // IoT Serial State
  const [iotDevice, setIotDevice] = useState<any>(null);
  const [iotStatus, setIotStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [iotLog, setIotLog] = useState<string[]>([]);
  const serialWriterRef = useRef<WritableStreamDefaultWriter | null>(null);

  const addIotLog = useCallback((msg: string) => {
    setIotLog(prev => [msg, ...prev].slice(0, 5));
  }, []);

  const connectIoT = async () => {
    if (!('serial' in navigator)) {
      alert("Browser Anda tidak mendukung Web Serial API. Gunakan Chrome atau Edge.");
      return;
    }

    try {
      setIotStatus('connecting');
      // @ts-ignore
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 9600 });
      
      const writer = port.writable.getWriter();
      serialWriterRef.current = writer;
      setIotDevice(port);
      setIotStatus('connected');
      addIotLog("Tersambung ke Perangkat IoT");
    } catch (err) {
      console.error(err);
      setIotStatus('disconnected');
      addIotLog("Gagal menyambungkan IoT");
    }
  };

  const disconnectIoT = async () => {
    if (serialWriterRef.current) {
      await serialWriterRef.current.releaseLock();
      serialWriterRef.current = null;
    }
    if (iotDevice) {
      await iotDevice.close();
      setIotDevice(null);
    }
    setIotStatus('disconnected');
    addIotLog("IoT terputus");
  };

  const triggerGate = async (command: string) => {
    if (iotStatus !== 'connected' || !serialWriterRef.current) {
      // Mock gate trigger for UI feedback if device not connected
      addIotLog(`Simulasi: Sinyal "${command}" dikirim`);
      return;
    }

    try {
      const encoder = new TextEncoder();
      await serialWriterRef.current.write(encoder.encode(command + '\n'));
      addIotLog(`Sinyal "${command}" terkirim ke IoT`);
      
      if (command === 'O') {
        setIsGateOpening(true);
        setTimeout(() => setIsGateOpening(false), 5000);
      }
    } catch (err) {
      console.error(err);
      addIotLog("Gagal mengirim sinyal ke IoT");
    }
  };

  // Update current time every minute for duration calculations
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const scanPlate = useCallback(async () => {
    if (!webcamRef.current) return;
    
    setIsScanning(true);
    setCameraError(null);
    
    try {
      const imageSrc = webcamRef.current.getScreenshot();
      if (!imageSrc) return; // Silent return if snapshot fails

      const base64Data = imageSrc.split(',')[1];
      
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [
          {
            parts: [
              { text: "TUGAS UTAMA: Deteksi Plat Nomor Polisi (Indonesia) pada Mobil/Motor. PERATURAN KETAT: 1. Jika ada Manusia, Hewan, atau Benda selain Plat Nomor, ABAIKAN TOTAL. 2. Jangan baca teks pada baju, spanduk, atau background. 3. Hanya kembalikan data jika terlihat PLAT NOMOR FISIK yang menempel pada kendaraan. 4. Jika tidak ada plat nomor yang VALID dan JELAS, wajib kembalikan plateNumber: null dan vehicleType: 'none'. Jangan berimajinasi atau menebak." },
              { inlineData: { data: base64Data, mimeType: "image/jpeg" } }
            ]
          }
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              plateNumber: { type: Type.STRING, nullable: true },
              vehicleType: { type: Type.STRING, enum: ["mobil", "motor", "none"] }
            },
            required: ["plateNumber", "vehicleType"]
          }
        }
      });

      const result = JSON.parse(response.text);
      
      // Secondary Validation: Indonesian Plate Format Regex
      // Usually: 1-2 letters, 1-4 digits, 1-3 letters (e.g., B 1234 ABC)
      const plateRegex = /^[A-Z]{1,2}\s?\d{1,4}\s?[A-Z]{1,3}$/;
      const rawPlate = result.plateNumber ? result.plateNumber.toUpperCase().replace(/\s/g, ' ') : null;
      const isValidFormat = rawPlate ? plateRegex.test(rawPlate.replace(/\s+/g, '')) : false;

      // Update real-time feedback with strict detection filtering
      if (result.vehicleType === 'none' || !isValidFormat) {
        setAiFeedback({ type: null, plate: null });
      } else if (result.vehicleType) {
        setAiFeedback({ 
          type: result.vehicleType as VehicleType, 
          plate: rawPlate
        });
      }

      if (result.vehicleType !== 'none' && isValidFormat && rawPlate && rawPlate.length > 3) {
        const detectedPlate = rawPlate;
        const detectedType = result.vehicleType as VehicleType;
        
        // Check if car is already in the system
        const parkedVehicle = records.find(r => r.plateNumber === detectedPlate && r.status === 'parked');
        
        if (!parkedVehicle) {
          // If not parked, it's a new entry (Check-In)
          setPlateInput(detectedPlate);
          setVehicleType(detectedType);
          
          const createEntry = () => {
            const newRecord: ParkingRecord = {
              id: Math.random().toString(36).substr(2, 9),
              plateNumber: detectedPlate,
              type: detectedType,
              entryTime: Date.now(),
              status: 'parked',
            };

            setRecords(prev => [newRecord, ...prev]);
            setPlateInput('');
            setActivePrintRecord(newRecord);
            setPrintType('ticket');
            triggerGate('O');
            addIotLog(`Auto: ${detectedPlate} masuk`);
          };
          
          createEntry();
        } else {
          // If already parked, it's a vehicle leaving (Check-Out)
          addIotLog(`AI: Mendeteksi keluar ${detectedPlate}`);
          handleExit(parkedVehicle.id);
        }
      }
    } catch (err: any) {
      // Slient fail for auto-scan to avoid UI noise
      console.log("Auto-scan skipped: no plate found or API busy");
    } finally {
      setIsScanning(false);
    }
  }, [addIotLog, records, triggerGate]);

  // Auto-scan plate periodically if input is empty and dashboard is active
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (activeView === 'dashboard' && !plateInput && !isScanning && !activePrintRecord) {
      interval = setInterval(() => {
        if (activeView === 'dashboard' && !plateInput && !isScanning && !activePrintRecord) {
          scanPlate();
        }
      }, 3000); 
    }
    return () => clearInterval(interval);
  }, [plateInput, isScanning, scanPlate, activeView, activePrintRecord]);

  const stats = useMemo<ParkingStats>(() => {
    const active = records.filter(r => r.status === 'parked');
    const today = records.filter(r => {
      const entry = new Date(r.entryTime);
      return entry.toDateString() === new Date().toDateString();
    });

    return {
      totalCars: today.filter(r => r.type === 'mobil').length,
      totalMotorcycles: today.filter(r => r.type === 'motor').length,
      activeCars: active.filter(r => r.type === 'mobil').length,
      activeMotorcycles: active.filter(r => r.type === 'motor').length,
      totalRevenue: records.reduce((acc, r) => acc + (r.fee || 0), 0),
    };
  }, [records]);

  // Automatic Print Logic
  useEffect(() => {
    if (activePrintRecord) {
      // Small delay to ensure the hidden print layout is rendered with the record data
      const printTimer = setTimeout(() => {
        window.print();
        // Clear the state after printing dialogue is closed/ignored
        setActivePrintRecord(null);
        setPrintType(null);
      }, 500);
      return () => clearTimeout(printTimer);
    }
  }, [activePrintRecord]);

  const handleCreateEntry = (e?: FormEvent) => {
    e?.preventDefault();
    if (!plateInput) return;

    if (records.some(r => r.plateNumber.toUpperCase() === plateInput.toUpperCase() && r.status === 'parked')) {
      alert('Kendaraan dengan plat nomor ini sudah terparkir!');
      return;
    }

    const newRecord: ParkingRecord = {
      id: Math.random().toString(36).substr(2, 9),
      plateNumber: plateInput.toUpperCase(),
      type: vehicleType,
      entryTime: Date.now(),
      status: 'parked',
    };

    setRecords([newRecord, ...records]);
    setPlateInput('');
    setActivePrintRecord(newRecord);
    setPrintType('ticket');
    triggerGate('O'); // Send 'O' (Open) signal to IoT
  };

  const handleExit = (id: string) => {
    const record = records.find(r => r.id === id);
    if (!record || record.status === 'exited') return;

    const exitTime = Date.now();
    const durationMs = exitTime - record.entryTime;
    const durationMins = Math.ceil(durationMs / (1000 * 60));
    const durationHours = Math.ceil(durationMins / 60);

    const rate = parkingRates[record.type];
    const fee = rate.initial + (Math.max(0, durationHours - 1) * rate.perHour);

    const updatedRecord: ParkingRecord = { ...record, exitTime, duration: durationMins, fee, status: 'exited' };
    
    setRecords(records.map(r => 
      r.id === id 
        ? updatedRecord
        : r
    ));
    setActivePrintRecord(updatedRecord);
    setPrintType('receipt');
    triggerGate('O'); // Send 'O' signal for exit as well
  };

  const calculateLiveDuration = (entryTime: number) => {
    const diff = Math.max(0, currentTime.getTime() - entryTime);
    return Math.floor(diff / (1000 * 60));
  };

  const chartData = [
    { name: 'Mobil', active: stats.activeCars, total: stats.totalCars },
    { name: 'Motor', active: stats.activeMotorcycles, total: stats.totalMotorcycles },
  ];

  const filteredActiveRecords = records.filter(r => 
    r.status === 'parked' && 
    r.plateNumber.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="flex h-screen bg-slate-50 text-slate-900 font-sans relative">
      
      {/* Print Overlay (Hidden unless printing) */}
      <div className="hidden print:block fixed inset-0 bg-white z-[999] p-8 font-mono">
        {activePrintRecord && (
          <div className="max-w-xs mx-auto border-2 border-dashed border-slate-300 p-6 flex flex-col items-center text-center">
            <h1 className="text-2xl font-black mb-1">PaPaO PARKING</h1>
            <p className="text-[10px] mb-4 uppercase tracking-widest text-slate-500">Professional Parking Solution</p>
            
            <div className="w-full border-t border-slate-200 my-4" />
            
            <h2 className="text-3xl font-black mb-2">{activePrintRecord.plateNumber}</h2>
            <p className="text-xs font-bold uppercase mb-4 px-3 py-1 bg-slate-100 rounded-full">{activePrintRecord.type}</p>
            
            <div className="w-full space-y-2 text-[11px] text-left">
              <div className="flex justify-between">
                <span className="font-bold">STATUS:</span>
                <span>{printType === 'ticket' ? 'CHECK-IN' : 'CHECK-OUT'}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-bold">MASUK:</span>
                <span>{format(activePrintRecord.entryTime, 'dd/MM/yyyy HH:mm')}</span>
              </div>
              {printType === 'receipt' && activePrintRecord.exitTime && (
                <>
                  <div className="flex justify-between">
                    <span className="font-bold">KELUAR:</span>
                    <span>{format(activePrintRecord.exitTime, 'dd/MM/yyyy HH:mm')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-bold">DURASI:</span>
                    <span>{formatDuration(activePrintRecord.duration || 0)}</span>
                  </div>
                  <div className="w-full border-t border-slate-200 my-2" />
                  <div className="flex justify-between text-lg font-black pt-2">
                    <span>TOTAL:</span>
                    <span>{formatCurrency(activePrintRecord.fee || 0)}</span>
                  </div>
                </>
              )}
            </div>
            
            <div className="w-full border-t border-slate-200 my-4" />
            <p className="text-[9px] text-slate-400 italic">Harap simpan struk ini sebagai bukti pembayaran. Terima kasih atas kunjungan Anda.</p>
          </div>
        )}
      </div>

      {/* Sidebar */}
      <aside className="w-64 bg-slate-900 hidden md:flex flex-col border-r border-slate-800 text-slate-300">
        <div className="p-6 flex items-center space-x-3">
          <div className="w-8 h-8 bg-blue-500 rounded flex items-center justify-center text-white font-bold italic">Pa</div>
          <span className="text-xl font-bold text-white tracking-tight">PaPaO</span>
        </div>
        
        <nav className="flex-1 px-4 space-y-1">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-3 py-4">Menu Utama</div>
          <button 
            onClick={() => setActiveView('dashboard')}
            className={cn(
              "w-full flex items-center px-4 py-2.5 rounded-xl text-xs font-bold transition-all group mb-1",
              activeView === 'dashboard' ? "bg-blue-600 text-white shadow-lg" : "hover:bg-slate-800 text-slate-400"
            )}
          >
            <LayoutDashboard className="w-4 h-4 mr-3" />
            Dashboard
          </button>
          
          <button 
            onClick={() => setActiveView('history')}
            className={cn(
              "w-full flex items-center px-4 py-2.5 rounded-xl text-xs font-bold transition-all group",
              activeView === 'history' ? "bg-blue-600 text-white shadow-lg" : "hover:bg-slate-800 text-slate-400"
            )}
          >
            <History className="w-4 h-4 mr-3" />
            Daftar Parkir
          </button>

          <button 
            onClick={() => setActiveView('revenue')}
            className={cn(
              "w-full flex items-center px-4 py-2.5 rounded-xl text-xs font-bold transition-all group mb-1",
              activeView === 'revenue' ? "bg-blue-600 text-white shadow-lg" : "hover:bg-slate-800 text-slate-400"
            )}
          >
            <Wallet className="w-4 h-4 mr-3" />
            Pendapatan
          </button>
          
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-3 py-4">IoT & Perangkat</div>
          <button 
            onClick={iotStatus === 'connected' ? disconnectIoT : connectIoT}
            className={cn(
              "w-full flex items-center px-4 py-2.5 rounded-xl text-xs font-bold transition-all group mb-1",
              iotStatus === 'connected' ? "bg-emerald-500/10 text-emerald-400" : "hover:bg-slate-800 text-slate-400"
            )}
          >
            <span className="mr-3">
              {iotStatus === 'connected' ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
            </span>
            {iotStatus === 'connected' ? "IoT Tersambung" : "Hubungkan IoT"}
          </button>
          
          <button 
            onClick={() => setActiveView('settings')}
            className={cn(
              "w-full flex items-center px-4 py-2.5 rounded-xl text-xs font-bold transition-all group",
              activeView === 'settings' ? "bg-blue-600 text-white shadow-lg" : "hover:bg-slate-800 text-slate-400"
            )}
          >
            <Settings className="w-4 h-4 mr-3" />
            Pengaturan
          </button>
        </nav>

        <div className="p-6 mt-auto">
          {iotLog.length > 0 && (
            <div className="mb-4 bg-black/20 rounded-lg p-3 border border-white/5">
              <div className="flex items-center gap-2 mb-2">
                <Activity className="w-3 h-3 text-blue-400" />
                <span className="text-[10px] font-bold uppercase text-slate-500">IoT Log</span>
              </div>
              <div className="space-y-1">
                {iotLog.map((log, i) => (
                  <p key={i} className="text-[10px] font-mono text-slate-400 truncate tracking-tight">
                    {`> ${log}`}
                  </p>
                ))}
              </div>
            </div>
          )}
          <div className="bg-slate-800/50 rounded-xl p-4 border border-slate-700/50">
            <div className="flex items-center gap-2 mb-1">
              <div className={cn("w-2 h-2 rounded-full", iotStatus === 'connected' ? "bg-emerald-500 animate-pulse" : "bg-slate-500")} />
              <span className="text-[10px] font-bold uppercase text-slate-400">Sistem Status</span>
            </div>
            <p className={cn("text-xs font-bold font-mono uppercase", iotStatus === 'connected' ? "text-emerald-400" : "text-slate-500")}>
              {iotStatus === 'connected' ? "IoT AKTIF" : "OFFLINE"}
            </p>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        
        {/* Gate Animation Overlay */}
        <AnimatePresence>
          {isGateOpening && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center"
            >
              <div className="bg-emerald-500/90 backdrop-blur-md text-white px-10 py-8 rounded-3xl shadow-2xl flex flex-col items-center gap-4 border border-emerald-400/30">
                <motion.div
                  animate={{ rotate: [0, -90, -90, 0] }}
                  transition={{ duration: 4, times: [0, 0.2, 0.8, 1] }}
                  className="w-32 h-2 bg-white rounded-full origin-left relative"
                >
                  <div className="absolute -left-2 -top-2 w-4 h-6 bg-slate-800 rounded-lg" />
                </motion.div>
                <div className="text-center">
                  <h3 className="text-2xl font-black tracking-tight mb-1">GATE OPENING</h3>
                  <p className="text-xs font-bold uppercase tracking-widest opacity-80 animate-pulse">Palang Otomatis Aktif</p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header */}
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-8 shadow-sm z-10 shrink-0">
          <div className="flex items-center space-x-4">
            <h1 className="text-lg font-bold text-slate-800 tracking-tight">PaPaO</h1>
            <div className="h-4 w-[1px] bg-slate-200 mx-2" />
            <span className="text-slate-500 text-xs font-medium bg-slate-100 px-3 py-1 rounded-full">
              {format(currentTime, 'EEEE, d MMMM yyyy', { locale: id })}
            </span>
          </div>
          <div className="flex items-center space-x-3">
            <div className="text-right mr-4 font-mono text-sm font-bold text-slate-700">
              {format(currentTime, 'HH:mm:ss')}
            </div>
            <button 
              onClick={() => triggerGate('O')}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-sm font-bold transition-all shadow-sm flex items-center gap-2"
            >
              <Zap className="w-4 h-4 fill-current" /> Buka Palang
            </button>
          </div>
        </header>

        {/* Main Body */}
        <div className="flex-1 overflow-y-auto p-8 space-y-8">
          
          {activeView === 'dashboard' && (
            <div className="space-y-8">
              {/* Stats Overview */}
              <section className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <StatCard 
              label="Total Pendapatan" 
              value={formatCurrency(stats.totalRevenue)} 
              subtext="Akumulasi biaya hari ini"
              color="text-emerald-600"
              icon={<Wallet className="w-5 h-5" />} 
            />
            <StatCard 
              label="Kendaraan Masuk" 
              value={(stats.totalCars + stats.totalMotorcycles).toString()} 
              subtext={`${stats.totalCars} Mobil | ${stats.totalMotorcycles} Motor`}
              icon={<LogIn className="w-5 h-5" />} 
            />
            <StatCard 
              label="Kendaraan Aktif" 
              value={(stats.activeCars + stats.activeMotorcycles).toString()} 
              subtext={`${stats.activeCars} Mobil | ${stats.activeMotorcycles} Motor`}
              icon={<Car className="w-5 h-5" />} 
            />
            <StatCard 
              label="Kapasitas Slot" 
              value="54 / 350" 
              subtext="Okupansi 84%"
              color="text-blue-600"
              icon={<LayoutDashboard className="w-5 h-5" />} 
            />
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* Left Column: Form & Active Table */}
            <div className="lg:col-span-8 space-y-8">
              
              {/* Check-In Form with Scan */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                <div className="grid grid-cols-1 md:grid-cols-2">
                  {/* Camera Section */}
                  <div className="bg-slate-900 relative min-h-[300px] flex items-center justify-center border-r border-slate-200">
                    <Webcam
                      ref={webcamRef}
                      audio={false}
                      screenshotFormat="image/jpeg"
                      className="w-full h-full object-cover"
                      videoConstraints={{ facingMode: "environment" }}
                      onUserMedia={() => console.log("Camera active")}
                      onUserMediaError={(err) => setCameraError("Izin kamera ditolak atau tidak ditemukan.")}
                      disablePictureInPicture={true}
                      forceScreenshotSourceSize={false}
                      imageSmoothing={true}
                      mirrored={false}
                      screenshotQuality={0.92}
                    />
                    
                    {/* High-Tech Scan Effects */}
                    <div className="absolute inset-0 border-2 border-dashed border-white/20 m-12 pointer-events-none rounded-lg overflow-hidden">
                      <motion.div 
                        animate={{ top: ['0%', '100%', '0%'] }}
                        transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
                        className="absolute left-0 right-0 h-1 bg-blue-500/50 shadow-[0_0_15px_rgba(59,130,246,0.8)] z-10"
                      />
                      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-blue-500/5 to-transparent opacity-30" />
                    </div>

                    <div className="absolute inset-6 pointer-events-none flex flex-col justify-between">
                      <div className="flex justify-between">
                        <div className="w-6 h-6 border-t-2 border-l-2 border-white/40" />
                        <div className="w-6 h-6 border-t-2 border-r-2 border-white/40" />
                      </div>
                      <div className="flex justify-between">
                        <div className="w-6 h-6 border-b-2 border-l-2 border-white/40" />
                        <div className="w-6 h-6 border-b-2 border-r-2 border-white/40" />
                      </div>
                    </div>
                    
                    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
                      {aiFeedback.type && (
                        <motion.div 
                          initial={{ scale: 0.8, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          className="bg-blue-600 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-xl flex items-center gap-2 border border-blue-400/30 mb-1"
                        >
                          {aiFeedback.type === 'mobil' ? <Car className="w-4 h-4" /> : <Bike className="w-4 h-4" />}
                          <span>TERDETEKSI: {aiFeedback.type.toUpperCase()}</span>
                        </motion.div>
                      )}
                      
                      <div className={cn(
                        "bg-black/60 backdrop-blur-md text-white px-4 py-1.5 rounded-full text-[10px] font-bold shadow-lg flex items-center gap-2 border border-white/10 transition-all",
                        isScanning ? "scale-105 border-blue-500/50" : ""
                      )}>
                        {isScanning ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin text-blue-400" />
                            <span className="animate-pulse">ANALISA AI...</span>
                          </>
                        ) : (
                          <>
                            <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" />
                            <span>AI AUTO-SCAN AKTIF</span>
                          </>
                        )}
                      </div>
                    </div>

                    {cameraError && (
                      <div className="absolute top-4 inset-x-4 bg-red-500/90 text-white text-[10px] font-bold py-2 px-3 rounded-lg text-center backdrop-blur-sm">
                        {cameraError}
                      </div>
                    )}
                  </div>

                  {/* Form Section */}
                  <div className="p-8 space-y-6">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                        <LogIn className="w-5 h-5" />
                      </div>
                      <h2 className="text-xl font-bold tracking-tight text-slate-800">Review Check-In</h2>
                    </div>
                    
                    <form onSubmit={handleCreateEntry} className="space-y-4">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Plat Nomor Terdeteksi</label>
                        <div className="flex gap-2">
                          <input 
                            type="text" 
                            value={plateInput}
                            onChange={(e) => setPlateInput(e.target.value)}
                            placeholder="Masukkan plat..."
                            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-mono font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 transition-all text-lg"
                          />
                          <button
                            type="button"
                            onClick={() => scanPlate()}
                            disabled={isScanning}
                            className={cn(
                              "px-4 bg-blue-600 text-white rounded-xl shadow-lg shadow-blue-600/20 hover:bg-blue-700 transition-all active:scale-95 disabled:opacity-50",
                              isScanning && "animate-pulse"
                            )}
                            title="Pindai Plat Sekarang"
                          >
                            <Scan className="w-5 h-5" />
                          </button>
                        </div>
                      </div>
                      
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Jenis Kendaraan</label>
                        <div className="flex bg-slate-50 border border-slate-200 rounded-xl p-1">
                          <button 
                            type="button"
                            onClick={() => setVehicleType('mobil')}
                            className={cn(
                              "flex-1 flex items-center justify-center gap-2 py-2 text-xs font-bold rounded-lg transition-all",
                              vehicleType === 'mobil' ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:bg-slate-100"
                            )}
                          >
                            <Car className="w-4 h-4" /> Mobil
                          </button>
                          <button 
                            type="button"
                            onClick={() => setVehicleType('motor')}
                            className={cn(
                              "flex-1 flex items-center justify-center gap-2 py-2 text-xs font-bold rounded-lg transition-all",
                              vehicleType === 'motor' ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:bg-slate-100"
                            )}
                          >
                            <Bike className="w-4 h-4" /> Motor
                          </button>
                        </div>
                      </div>

                      <button 
                        type="submit"
                        className="w-full bg-slate-900 hover:bg-blue-600 text-white font-bold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2 mt-4"
                      >
                        Konfirmasi Masuk <ChevronRight className="w-4 h-4" />
                      </button>

                      <button 
                        type="button"
                        onClick={() => { setPlateInput(''); setVehicleType('mobil'); }}
                        className="w-full py-2 text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-slate-600 transition-colors"
                      >
                        Reset Form
                      </button>
                    </form>
                  </div>
                </div>
              </div>

              {/* Table Card */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col min-h-[400px]">
                <div className="px-8 py-5 border-b border-slate-100 flex items-center justify-between bg-white sticky top-0 z-20">
                  <div className="flex items-center gap-3">
                    <h3 className="font-bold text-slate-800 uppercase tracking-tight">Kendaraan Sedang Parkir</h3>
                    <div className="flex gap-2 text-[10px]">
                      <span className="font-bold px-2 py-0.5 bg-blue-50 text-blue-600 rounded-full border border-blue-100">
                        {stats.activeCars} Mobil
                      </span>
                      <span className="font-bold px-2 py-0.5 bg-slate-50 text-slate-600 rounded-full border border-slate-200">
                        {stats.activeMotorcycles} Motor
                      </span>
                    </div>
                  </div>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />
                    <input 
                      type="text" 
                      placeholder="Cari plat..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="bg-slate-50 border border-slate-200 rounded-full pl-9 pr-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 transition-all w-48"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/80 backdrop-blur-sm">
                      <tr className="text-slate-500 text-[10px] font-bold uppercase tracking-widest border-b border-slate-100">
                        <th className="px-8 py-4">Plat Nomor</th>
                        <th className="px-8 py-4">Tipe</th>
                        <th className="px-8 py-4">Waktu Masuk</th>
                        <th className="px-8 py-4">Durasi</th>
                        <th className="px-8 py-4 text-right">Tindakan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <AnimatePresence initial={false}>
                        {filteredActiveRecords.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-8 py-20 text-center text-sm text-slate-400 italic">
                              Tidak ada kendaraan terparkir.
                            </td>
                          </tr>
                        ) : (
                          filteredActiveRecords.map((record) => (
                            <motion.tr 
                              key={record.id}
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              className="hover:bg-slate-50 transition-colors group"
                            >
                              <td className="px-8 py-4">
                                <span className="font-mono font-bold text-slate-800 text-lg tracking-tight group-hover:text-blue-600 transition-colors">
                                  {record.plateNumber}
                                </span>
                              </td>
                              <td className="px-8 py-4">
                                <span className={cn(
                                  "text-[10px] font-bold px-2.5 py-1 rounded-lg uppercase tracking-tight",
                                  record.type === 'mobil' ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-700"
                                )}>
                                  {record.type}
                                </span>
                              </td>
                              <td className="px-8 py-4 text-xs font-medium text-slate-500">
                                {format(record.entryTime, 'HH:mm:ss')}
                              </td>
                              <td className="px-8 py-4">
                                <div className="flex items-center gap-2 text-slate-700 font-bold font-mono text-xs">
                                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                                  {formatDuration(calculateLiveDuration(record.entryTime))}
                                </div>
                              </td>
                               <td className="px-8 py-4 text-right">
                                <button 
                                  onClick={() => handleExit(record.id)}
                                  className="px-4 py-2 bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-700 rounded-lg text-xs font-bold transition-all shadow-sm"
                                >
                                  Check Out
                                </button>
                              </td>
                            </motion.tr>
                          ))
                        )}
                      </AnimatePresence>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Right Column: Analytics & Activity */}
            <div className="lg:col-span-4 space-y-8">
              
              {/* Analytics Summary */}
              <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
                <h3 className="font-bold text-slate-800 uppercase tracking-tight mb-6">Analisis Trafik</h3>
                <div className="h-[200px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 0, right: 0, left: -30, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis 
                        dataKey="name" 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fontSize: 11, fontWeight: 600, fill: '#64748B' }} 
                      />
                      <YAxis 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fontSize: 10, fill: '#64748B' }} 
                      />
                      <Tooltip 
                        cursor={{ fill: '#F8FAFC' }} 
                        contentStyle={{ 
                          backgroundColor: '#1E293B', 
                          border: 'none', 
                          borderRadius: '12px',
                          color: '#fff',
                          fontSize: '11px',
                          padding: '12px'
                        }}
                      />
                      <Bar dataKey="active" radius={[6, 6, 0, 0]} barSize={40}>
                        {chartData.map((_, index) => (
                          <Cell key={`cell-${index}`} fill={index === 0 ? '#3B82F6' : '#94A3B8'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-6 pt-6 border-t border-slate-100 flex justify-between">
                   <div className="text-center">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Hunian</p>
                      <p className="text-xl font-bold text-slate-800">84%</p>
                   </div>
                   <div className="text-center">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Harian</p>
                      <p className="text-xl font-bold text-slate-800">+{stats.totalCars + stats.totalMotorcycles}</p>
                   </div>
                   <div className="text-center">
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Rata2/Jam</p>
                      <p className="text-xl font-bold text-slate-800">24</p>
                   </div>
                </div>
              </div>

              {/* Activity Timeline Card */}
              <div className="bg-white rounded-2xl border border-slate-200 flex flex-col shadow-sm max-h-[500px]">
                <div className="px-8 py-5 border-b border-slate-100">
                  <h3 className="font-bold text-slate-800 uppercase tracking-tight">Status Aktivitas</h3>
                </div>
                <div className="p-8 overflow-y-auto space-y-8 scroll-smooth">
                  {records.filter(r => r.status === 'exited').slice(0, 8).map((record, index) => (
                    <div key={record.id} className="flex gap-4 relative group">
                      {/* Timeline Line */}
                      {index !== records.filter(r => r.status === 'exited').slice(0, 8).length - 1 && (
                        <div className="absolute left-[7px] top-[24px] bottom-[-32px] w-[2px] bg-slate-100" />
                      )}
                      
                      <div className="relative z-10">
                        <div className="w-4 h-4 rounded-full bg-emerald-500 ring-4 ring-white shadow-sm mt-1" />
                      </div>
                      
                      <div className="flex-1">
                        <div className="flex justify-between items-start mb-1">
                          <span className="text-xs font-bold text-slate-800 uppercase tracking-tight flex items-center gap-1.5">
                            Check Out
                            <ChevronRight className="w-3 h-3 text-slate-300" />
                            {record.plateNumber}
                          </span>
                          <span className="text-[10px] font-bold text-slate-400 font-mono">
                            {format(record.exitTime!, 'HH:mm')}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                           <p className="text-[11px] text-slate-500 font-medium">
                            {formatDuration(record.duration || 0)} • {formatCurrency(record.fee || 0)}
                          </p>
                          <CircleCheck className="w-3 h-3 text-emerald-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                        </div>
                      </div>
                    </div>
                  ))}
                  
                  {records.filter(r => r.status === 'exited').length === 0 && (
                    <div className="text-center py-10">
                       <History className="w-8 h-8 text-slate-200 mx-auto mb-3" />
                       <p className="text-[11px] text-slate-400 font-medium italic">Belum ada aktivitas.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

        {activeView === 'history' && (
          /* Historical List View */
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col min-h-[600px]">
            <div className="px-8 py-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-slate-800 tracking-tight">Daftar Transaksi Parkir</h2>
                <p className="text-sm text-slate-500">Seluruh riwayat kendaraan masuk dan keluar.</p>
              </div>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-300" />
                <input 
                  type="text" 
                  placeholder="Cari riwayat (plat)..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-full pl-9 pr-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 transition-all w-64"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50">
                  <tr className="text-slate-500 text-[11px] font-bold uppercase tracking-widest border-b border-slate-100">
                    <th className="px-8 py-5">Status</th>
                    <th className="px-8 py-5">Plat Nomor</th>
                    <th className="px-8 py-5">Jenis</th>
                    <th className="px-8 py-5">Masuk</th>
                    <th className="px-8 py-5">Keluar</th>
                    <th className="px-8 py-5">Durasi</th>
                    <th className="px-8 py-5 text-right">Biaya</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {records
                    .filter(r => r.plateNumber.toLowerCase().includes(searchQuery.toLowerCase()))
                    .length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-8 py-20 text-center text-sm text-slate-400 italic font-medium">
                        Belum ada data transaksi yang ditemukan.
                      </td>
                    </tr>
                  ) : (
                    records
                      .filter(r => r.plateNumber.toLowerCase().includes(searchQuery.toLowerCase()))
                      .map((record) => (
                        <tr key={record.id} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-8 py-5">
                            <span className={cn(
                              "flex items-center gap-1.5 text-[10px] font-bold px-2 py-1 rounded-md uppercase",
                              record.status === 'parked' ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"
                            )}>
                              <div className={cn("w-1.5 h-1.5 rounded-full", record.status === 'parked' ? "bg-emerald-500 animate-pulse" : "bg-slate-400")} />
                              {record.status === 'parked' ? 'Parkir' : 'Selesai'}
                            </span>
                          </td>
                          <td className="px-8 py-5">
                            <span className="font-mono font-bold text-slate-800 tracking-tight">{record.plateNumber}</span>
                          </td>
                          <td className="px-8 py-5">
                            <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                              {record.type === 'mobil' ? <Car className="w-3.5 h-3.5" /> : <Bike className="w-3.5 h-3.5" />}
                              <span className="capitalize">{record.type}</span>
                            </div>
                          </td>
                          <td className="px-8 py-5 text-xs text-slate-500">{format(record.entryTime, 'dd/MM HH:mm')}</td>
                          <td className="px-8 py-5 text-xs text-slate-500">
                            {record.exitTime ? format(record.exitTime, 'dd/MM HH:mm') : '-'}
                          </td>
                          <td className="px-8 py-5 text-xs font-bold text-slate-700">
                            {record.duration ? formatDuration(record.duration) : formatDuration(calculateLiveDuration(record.entryTime))}
                          </td>
                          <td className="px-8 py-5 text-right font-mono font-bold text-slate-900">
                            {record.fee ? formatCurrency(record.fee) : '-'}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          )}

          {activeView === 'revenue' && (
            <div className="space-y-8">
              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-bold text-slate-800 tracking-tight">Analisis Pendapatan</h2>
                <div className="flex gap-2">
                  <span className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-600">Hari Ini</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <StatCard 
                  label="Total Pendapatan" 
                  value={formatCurrency(stats.totalRevenue)} 
                  subtext="Total transaksi hari ini"
                  color="text-emerald-600"
                  icon={<Wallet className="w-5 h-5" />} 
                />
                <StatCard 
                  label="Pendapatan Mobil" 
                  value={formatCurrency(records.filter(r => r.type === 'mobil').reduce((acc, r) => acc + (r.fee || 0), 0))} 
                  subtext="Dari kendaraan roda empat"
                  icon={<Car className="w-5 h-5" />} 
                />
                <StatCard 
                  label="Pendapatan Motor" 
                  value={formatCurrency(records.filter(r => r.type === 'motor').reduce((acc, r) => acc + (r.fee || 0), 0))} 
                  subtext="Dari kendaraan roda dua"
                  icon={<Bike className="w-5 h-5" />} 
                />
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
                <div className="flex items-center justify-between mb-8">
                  <h3 className="font-bold text-slate-800 uppercase tracking-tight">Tren Pendapatan Harian</h3>
                </div>
                <div className="h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fontWeight: 600, fill: '#64748B' }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip 
                        contentStyle={{ backgroundColor: '#1E293B', border: 'none', borderRadius: '12px', color: '#fff' }}
                        itemStyle={{ color: '#fff' }}
                      />
                      <Bar dataKey="total" name="Total Kendaraan" fill="#3B82F6" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {activeView === 'settings' && (
            <div className="max-w-3xl space-y-8">
              <h2 className="text-2xl font-bold text-slate-800 tracking-tight">Pengaturan Sistem</h2>

              {/* IoT Section */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
                <div className="p-8 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div className={cn(
                      "p-3 rounded-xl",
                      iotStatus === 'connected' ? "bg-emerald-50 text-emerald-600" : "bg-slate-50 text-slate-400"
                    )}>
                      <Cpu className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-800">Koneksi IoT (Palang Otomatis)</h3>
                      <p className="text-xs text-slate-500">Hubungkan perangkat keras melalui Web Serial API.</p>
                    </div>
                  </div>
                  <button 
                    onClick={iotStatus === 'connected' ? disconnectIoT : connectIoT}
                    className={cn(
                      "px-6 py-2.5 rounded-xl text-sm font-bold transition-all",
                      iotStatus === 'connected' 
                        ? "bg-slate-100 text-slate-600 hover:bg-red-50 hover:text-red-600" 
                        : "bg-blue-600 text-white shadow-lg hover:bg-blue-700"
                    )}
                  >
                    {iotStatus === 'connected' ? "Putuskan Koneksi" : "Hubungkan Sekarang"}
                  </button>
                </div>
                {iotStatus === 'connected' && (
                  <div className="p-8 bg-slate-50/50">
                    <div className="flex items-center gap-2 mb-4">
                      <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                      <span className="text-[11px] font-bold text-slate-600 uppercase">Status: Connected (9600 bps)</span>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <button 
                        onClick={() => triggerGate('O')}
                        className="py-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2"
                      >
                        <Zap className="w-3.5 h-3.5 text-emerald-500" /> Test Buka (O)
                      </button>
                      <button 
                        onClick={() => triggerGate('C')}
                        className="py-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2"
                      >
                        <Zap className="w-3.5 h-3.5 text-red-500" /> Test Tutup (C)
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Rates Section */}
              <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm space-y-6">
                <div className="flex items-center gap-4 mb-2">
                  <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                    <Wallet className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800">Tarif Parkir</h3>
                    <p className="text-xs text-slate-500">Konfigurasi biaya per jam untuk setiap jenis kendaraan.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <Car className="w-4 h-4 text-slate-400" />
                      <label className="text-xs font-bold text-slate-600 uppercase">Tarif Mobil (Rp/Jam)</label>
                    </div>
                    <input 
                      type="number"
                      value={parkingRates.mobil.perHour}
                      onChange={(e) => setParkingRates({ ...parkingRates, mobil: { ...parkingRates.mobil, perHour: parseInt(e.target.value) || 0 } })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-mono font-bold focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 transition-all"
                    />
                  </div>
                  <div className="space-y-4">
                    <div className="flex items-center gap-2">
                      <Bike className="w-4 h-4 text-slate-400" />
                      <label className="text-xs font-bold text-slate-600 uppercase">Tarif Motor (Rp/Jam)</label>
                    </div>
                    <input 
                      type="number"
                      value={parkingRates.motor.perHour}
                      onChange={(e) => setParkingRates({ ...parkingRates, motor: { ...parkingRates.motor, perHour: parseInt(e.target.value) || 0 } })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-mono font-bold focus:ring-2 focus:ring-blue-500/10 focus:border-blue-500 transition-all"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function NavLink({ icon, label, active = false }: { icon: ReactNode, label: string, active?: boolean }) {
  return (
    <a 
      href="#" 
      className={cn(
        "flex items-center px-4 py-2.5 rounded-xl text-xs font-bold transition-all group",
        active 
          ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20" 
          : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
      )}
    >
      <span className={cn("mr-3 transition-colors", active ? "text-white" : "text-slate-500 group-hover:text-slate-300")}>
        {icon}
      </span>
      {label}
    </a>
  );
}

function StatCard({ label, value, subtext, icon, color = "text-slate-900" }: { label: string, value: string, subtext: string, icon: ReactNode, color?: string }) {
  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition-shadow group">
      <div className="flex justify-between items-start mb-3">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{label}</p>
        <div className="text-slate-200 group-hover:text-slate-300 transition-colors">{icon}</div>
      </div>
      <h2 className={cn("text-2xl font-bold tracking-tight mb-1", color)}>{value}</h2>
      <p className="text-[10px] text-slate-400 font-medium font-mono">{subtext}</p>
    </div>
  );
}

