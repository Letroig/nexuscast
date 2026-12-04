/**
 * NexusAudioHelper v3 — Studio-Smooth Windows 10/11 WASAPI Audio Capture & Mixer.
 *
 * Key upgrades in v3:
 *  - Win32 timeBeginPeriod(1) -> 1ms timer precision (eliminates 15.6ms Windows sleep jitter!)
 *  - Dedicated background thread for audio-session discovery -> ZERO 1.5s audio stutters!
 *  - 100ms WASAPI ring + smooth per-stream pre-buffering -> zero crackles even under heavy GPU/CPU load!
 *  - Exact single-window audio capture (`--include-hwnd <hwnd>` + UWP ApplicationFrameHost unwrapping!)
 *  - Full-screen mode strictly blocks ALL Discord / DiscordPTB / DiscordCanary / Vesktop / TeamSpeak / NexusCast!
 */
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

class NexusAudioHelper
{
    const string VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK = "VAD\\Process_Loopback";
    static readonly Guid CLSID_MMDeviceEnumerator = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
    static readonly Guid IID_IAudioSessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
    static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");

    const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
    const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
    const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;

    const int PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0;

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
    {
        public uint TargetProcessId;
        public int ProcessLoopbackMode;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct AUDIOCLIENT_ACTIVATION_PARAMS
    {
        public int ActivationType; // 1 = PROCESS_LOOPBACK
        public AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS ProcessLoopbackParams;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BLOB
    {
        public uint cbSize;
        public IntPtr pBlobData;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public BLOB blob;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAgileObject { }

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceCompletionHandler
    {
        void ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation);
    }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceAsyncOperation
    {
        void GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        int NotImpl1();
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        int NotImpl1();
        int NotImpl2();
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int SessionCount);
        [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl2 Session);
    }

    [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int pRetVal);
        int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8(); int NotImpl9();
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
        [PreserveSig] int IsSystemSoundsSession();
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig] int Initialize(int ShareMode, uint StreamFlags, long hnsBufferDuration, long hnsPeriodicity, ref WAVEFORMATEX pFormat, IntPtr AudioSessionGuid);
        [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
        [PreserveSig] int GetStreamLatency(out long phnsLatency);
        [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
        [PreserveSig] int IsFormatSupported(int ShareMode, ref WAVEFORMATEX pFormat, out IntPtr ppClosestMatch);
        [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
        [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr eventHandle);
        [PreserveSig] int GetService([In] ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
        [PreserveSig] int ReleaseBuffer(uint NumFramesRead);
        [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    [DllImport("winmm.dll")]
    static extern uint timeBeginPeriod(uint uPeriod);

    [DllImport("winmm.dll")]
    static extern uint timeEndPeriod(uint uPeriod);

    [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = false)]
    static extern void ActivateAudioInterfaceAsync(
        [MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
        [In] ref Guid riid,
        [In] ref PROPVARIANT activationParams,
        IActivateAudioInterfaceCompletionHandler completionHandler,
        out IActivateAudioInterfaceAsyncOperation activationOperation
    );

    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    struct PROCESSENTRY32
    {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    [ComVisible(true)]
    class ActivationHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject
    {
        public ManualResetEvent Done = new ManualResetEvent(false);
        public int Hr = -1;
        public IAudioClient Client;
        public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op)
        {
            object obj;
            op.GetActivateResult(out Hr, out obj);
            Client = obj as IAudioClient;
            Done.Set();
        }
    }

    class ProcessInfo
    {
        public uint Pid;
        public uint ParentPid;
        public string Name;
    }

    static Dictionary<uint, ProcessInfo> SnapshotProcesses()
    {
        var map = new Dictionary<uint, ProcessInfo>();
        IntPtr snap = CreateToolhelp32Snapshot(0x00000002, 0);
        if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return map;
        try
        {
            var entry = new PROCESSENTRY32();
            entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
            if (Process32First(snap, ref entry))
            {
                do
                {
                    map[entry.th32ProcessID] = new ProcessInfo
                    {
                        Pid = entry.th32ProcessID,
                        ParentPid = entry.th32ParentProcessID,
                        Name = entry.szExeFile ?? ""
                    };
                } while (Process32Next(snap, ref entry));
            }
        }
        finally
        {
            CloseHandle(snap);
        }
        return map;
    }

    static bool IsBlockedProcess(uint pid, Dictionary<uint, ProcessInfo> procs, List<string> blockedSubstrings)
    {
        uint cur = pid;
        for (int depth = 0; depth < 8; depth++)
        {
            ProcessInfo info;
            if (!procs.TryGetValue(cur, out info)) break;
            string lower = info.Name.ToLowerInvariant();
            foreach (var b in blockedSubstrings)
            {
                if (lower.Contains(b)) return true;
            }
            if (info.ParentPid == 0 || info.ParentPid == cur) break;
            cur = info.ParentPid;
        }
        return false;
    }

    static uint FindSameNameRoot(uint pid, Dictionary<uint, ProcessInfo> procs)
    {
        ProcessInfo start;
        if (!procs.TryGetValue(pid, out start)) return pid;
        string targetName = start.Name;
        uint cur = pid;
        for (int depth = 0; depth < 8; depth++)
        {
            ProcessInfo info;
            if (!procs.TryGetValue(cur, out info)) break;
            ProcessInfo parent;
            if (info.ParentPid != 0 && info.ParentPid != cur && procs.TryGetValue(info.ParentPid, out parent) &&
                string.Equals(parent.Name, targetName, StringComparison.OrdinalIgnoreCase))
            {
                cur = parent.Pid;
            }
            else
            {
                break;
            }
        }
        return cur;
    }

    // Resolves real process PID for both standard Win32 windows AND UWP apps (ApplicationFrameHost)
    static uint ResolveRealWindowPid(IntPtr hwnd, Dictionary<uint, ProcessInfo> procs)
    {
        uint topPid = 0;
        GetWindowThreadProcessId(hwnd, out topPid);
        if (topPid == 0) return 0;

        ProcessInfo topInfo;
        if (procs.TryGetValue(topPid, out topInfo) &&
            topInfo.Name.Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase))
        {
            uint realChildPid = 0;
            EnumChildWindows(hwnd, (childHwnd, _lp) =>
            {
                uint cpid = 0;
                GetWindowThreadProcessId(childHwnd, out cpid);
                if (cpid != 0 && cpid != topPid)
                {
                    realChildPid = cpid;
                    return false; // found!
                }
                return true;
            }, IntPtr.Zero);
            if (realChildPid != 0) topPid = realChildPid;
        }

        return FindSameNameRoot(topPid, procs);
    }

    class AppAudioStream : IDisposable
    {
        public uint RootPid;
        public string Name;
        public IAudioClient Client;
        public IAudioCaptureClient Capture;

        // Stereo 48kHz Int16 ring buffer (holds up to ~300ms = 14400 frames = 28800 samples)
        const int CAP_SAMPLES = 14400 * 2;
        const int TARGET_PREBUFFER = 1920 * 2; // 40ms smooth pre-buffer per stream
        short[] ring = new short[CAP_SAMPLES];
        int readPos = 0;
        int writePos = 0;
        int availSamples = 0;
        bool primed = false;
        short lastL = 0;
        short lastR = 0;
        byte[] tmpBytes = new byte[32768];
        public volatile bool Dead = false;

        public void DrainFromWasapi()
        {
            if (Dead || Capture == null) return;
            try
            {
                uint packetFrames;
                while (Capture.GetNextPacketSize(out packetFrames) == 0 && packetFrames > 0)
                {
                    IntPtr dataPtr;
                    uint framesRead, flags;
                    ulong devPos, qpcPos;
                    int hr = Capture.GetBuffer(out dataPtr, out framesRead, out flags, out devPos, out qpcPos);
                    if (hr != 0)
                    {
                        Dead = true;
                        break;
                    }
                    try
                    {
                        int samples = (int)(framesRead * 2);
                        int byteCount = samples * 2;
                        if (samples > 0)
                        {
                            // Trim smoothly back to 60ms if ring exceeds 180ms (prevents latency drift)
                            if (availSamples + samples > CAP_SAMPLES)
                            {
                                int targetKeep = 2880 * 2;
                                int drop = Math.Max(0, (availSamples + samples) - targetKeep);
                                if (drop > availSamples) drop = availSamples;
                                drop &= ~1; // keep stereo L/R alignment!
                                readPos = (readPos + drop) % CAP_SAMPLES;
                                availSamples -= drop;
                            }

                            if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || dataPtr == IntPtr.Zero)
                            {
                                for (int i = 0; i < samples; i++)
                                {
                                    ring[writePos] = 0;
                                    writePos = (writePos + 1) % CAP_SAMPLES;
                                }
                            }
                            else
                            {
                                if (byteCount > tmpBytes.Length) tmpBytes = new byte[byteCount];
                                Marshal.Copy(dataPtr, tmpBytes, 0, byteCount);
                                for (int i = 0; i < samples; i++)
                                {
                                    short s = (short)(tmpBytes[i * 2] | (tmpBytes[i * 2 + 1] << 8));
                                    ring[writePos] = s;
                                    writePos = (writePos + 1) % CAP_SAMPLES;
                                }
                            }
                            availSamples += samples;
                            if (!primed && availSamples >= TARGET_PREBUFFER)
                            {
                                primed = true;
                            }
                        }
                    }
                    finally
                    {
                        Capture.ReleaseBuffer(framesRead);
                    }
                }
            }
            catch
            {
                Dead = true;
            }
        }

        public void MixInto(int[] mixAccum, int sampleCount)
        {
            if (!primed) return;

            if (availSamples >= sampleCount)
            {
                for (int i = 0; i < sampleCount; i++)
                {
                    short s = ring[readPos];
                    mixAccum[i] += s;
                    if ((i & 1) == 0) lastL = s; else lastR = s;
                    readPos = (readPos + 1) % CAP_SAMPLES;
                }
                availSamples -= sampleCount;
            }
            else
            {
                // Drain remaining + gentle fade-out to zero (eliminates audible clicks!) then re-prime
                int take = availSamples & ~1;
                for (int i = 0; i < take; i++)
                {
                    short s = ring[readPos];
                    mixAccum[i] += s;
                    if ((i & 1) == 0) lastL = s; else lastR = s;
                    readPos = (readPos + 1) % CAP_SAMPLES;
                }
                availSamples -= take;
                for (int i = take; i < sampleCount; i += 2)
                {
                    lastL = (short)((lastL * 7) / 8);
                    lastR = (short)((lastR * 7) / 8);
                    mixAccum[i] += lastL;
                    if (i + 1 < sampleCount) mixAccum[i + 1] += lastR;
                }
                primed = false;
            }
        }

        public void Dispose()
        {
            Dead = true;
            try { if (Client != null) Client.Stop(); } catch { }
            try { if (Capture != null) Marshal.ReleaseComObject(Capture); } catch { }
            try { if (Client != null) Marshal.ReleaseComObject(Client); } catch { }
            Capture = null;
            Client = null;
        }
    }

    static AppAudioStream OpenIncludeStream(uint rootPid, string name)
    {
        var p = new AUDIOCLIENT_ACTIVATION_PARAMS
        {
            ActivationType = 1,
            ProcessLoopbackParams = new AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
            {
                TargetProcessId = rootPid,
                ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE
            }
        };

        IntPtr ptr = Marshal.AllocHGlobal(Marshal.SizeOf(p));
        try
        {
            Marshal.StructureToPtr(p, ptr, false);
            var pv = new PROPVARIANT
            {
                vt = 65,
                blob = new BLOB { cbSize = (uint)Marshal.SizeOf(p), pBlobData = ptr }
            };

            var handler = new ActivationHandler();
            Guid iid = IID_IAudioClient;
            IActivateAudioInterfaceAsyncOperation op;
            ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, ref iid, ref pv, handler, out op);
            if (!handler.Done.WaitOne(2000) || handler.Hr != 0 || handler.Client == null)
            {
                return null;
            }

            var wfx = new WAVEFORMATEX
            {
                wFormatTag = 1,
                nChannels = 2,
                nSamplesPerSec = 48000,
                wBitsPerSample = 16,
                nBlockAlign = 4,
                nAvgBytesPerSec = 48000 * 4,
                cbSize = 0
            };

            uint flags = AUDCLNT_STREAMFLAGS_LOOPBACK
                       | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                       | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;

            // 100ms WASAPI internal buffer -> rock solid even during heavy game frame drops!
            int hr = handler.Client.Initialize(0, flags, 1000000 /* 100ms */, 0, ref wfx, IntPtr.Zero);
            if (hr != 0) return null;

            object capObj;
            Guid capIid = IID_IAudioCaptureClient;
            hr = handler.Client.GetService(ref capIid, out capObj);
            if (hr != 0 || capObj == null) return null;

            hr = handler.Client.Start();
            if (hr != 0) return null;

            return new AppAudioStream
            {
                RootPid = rootPid,
                Name = name,
                Client = handler.Client,
                Capture = (IAudioCaptureClient)capObj
            };
        }
        catch
        {
            return null;
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
    }

    static HashSet<uint> DiscoverAllowedRootPids(Dictionary<uint, ProcessInfo> procs, List<string> blockedSubstrings)
    {
        var allowed = new HashSet<uint>();
        try
        {
            var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator));
            IMMDevice dev;
            if (enumerator.GetDefaultAudioEndpoint(0 /* eRender */, 1 /* eMultimedia */, out dev) == 0 && dev != null)
            {
                Guid iid = IID_IAudioSessionManager2;
                object mgrObj;
                if (dev.Activate(ref iid, 23, IntPtr.Zero, out mgrObj) == 0 && mgrObj != null)
                {
                    var mgr = (IAudioSessionManager2)mgrObj;
                    IAudioSessionEnumerator sessEnum;
                    if (mgr.GetSessionEnumerator(out sessEnum) == 0 && sessEnum != null)
                    {
                        int count;
                        sessEnum.GetCount(out count);
                        for (int i = 0; i < count; i++)
                        {
                            IAudioSessionControl2 ctrl;
                            if (sessEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                            try
                            {
                                uint pid;
                                ctrl.GetProcessId(out pid);
                                if (pid == 0) continue;
                                if (IsBlockedProcess(pid, procs, blockedSubstrings)) continue;
                                uint rootPid = FindSameNameRoot(pid, procs);
                                if (IsBlockedProcess(rootPid, procs, blockedSubstrings)) continue;
                                allowed.Add(rootPid);
                            }
                            finally
                            {
                                Marshal.ReleaseComObject(ctrl);
                            }
                        }
                        Marshal.ReleaseComObject(sessEnum);
                    }
                    Marshal.ReleaseComObject(mgr);
                }
                Marshal.ReleaseComObject(dev);
            }
            Marshal.ReleaseComObject(enumerator);
        }
        catch
        {
        }
        return allowed;
    }

    [MTAThread]
    static int Main(string[] args)
    {
        // Request 1ms Windows multimedia timer precision -> eliminates 15.6ms sleep cuts!
        timeBeginPeriod(1);
        try
        {
            return Run(args);
        }
        finally
        {
            timeEndPeriod(1);
        }
    }

    static int Run(string[] args)
    {
        var blockedSubstrings = new List<string> { "discord", "vesktop", "armcord", "teamspeak", "ts3client", "nexuscast" };
        long includeHwnd = 0;
        uint includePid = 0;
        bool testOnly = false;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--exclude-names" && i + 1 < args.Length)
            {
                foreach (var raw in args[++i].Split(','))
                {
                    string s = raw.Trim().ToLowerInvariant().Replace(".exe", "");
                    if (s.Length > 0 && !blockedSubstrings.Contains(s)) blockedSubstrings.Add(s);
                }
            }
            else if (args[i] == "--include-hwnd" && i + 1 < args.Length)
            {
                long.TryParse(args[++i], out includeHwnd);
            }
            else if (args[i] == "--include-pid" && i + 1 < args.Length)
            {
                uint.TryParse(args[++i], out includePid);
            }
            else if (args[i] == "--test")
            {
                testOnly = true;
            }
        }

        if (includeHwnd != 0 && includePid == 0)
        {
            var procs = SnapshotProcesses();
            includePid = ResolveRealWindowPid(new IntPtr(includeHwnd), procs);
        }

        object streamsLock = new object();
        var activeStreams = new Dictionary<uint, AppAudioStream>();
        bool stopping = false;

        Action refreshStreams = () =>
        {
            var procs = SnapshotProcesses();
            HashSet<uint> targetPids;
            if (includePid > 0)
            {
                targetPids = new HashSet<uint> { includePid };
            }
            else
            {
                targetPids = DiscoverAllowedRootPids(procs, blockedSubstrings);
            }

            // Determine what to add/remove WITHOUT holding lock during slow COM activation!
            List<uint> existingPids;
            lock (streamsLock)
            {
                existingPids = new List<uint>(activeStreams.Keys);
            }

            var toRemove = new List<uint>();
            foreach (var pid in existingPids)
            {
                bool isDead;
                lock (streamsLock)
                {
                    isDead = !activeStreams.ContainsKey(pid) || activeStreams[pid].Dead;
                }
                if (isDead || !procs.ContainsKey(pid) || !targetPids.Contains(pid))
                {
                    toRemove.Add(pid);
                }
            }

            var toAdd = new List<uint>();
            foreach (var pid in targetPids)
            {
                if (!existingPids.Contains(pid)) toAdd.Add(pid);
            }

            // Open new WASAPI clients OFF the audio thread!
            var newlyOpened = new List<AppAudioStream>();
            foreach (var pid in toAdd)
            {
                string name = procs.ContainsKey(pid) ? procs[pid].Name : ("pid:" + pid);
                var st = OpenIncludeStream(pid, name);
                if (st != null) newlyOpened.Add(st);
            }

            var disposedList = new List<AppAudioStream>();
            lock (streamsLock)
            {
                foreach (var pid in toRemove)
                {
                    AppAudioStream st;
                    if (activeStreams.TryGetValue(pid, out st))
                    {
                        activeStreams.Remove(pid);
                        disposedList.Add(st);
                    }
                }
                foreach (var st in newlyOpened)
                {
                    if (!activeStreams.ContainsKey(st.RootPid))
                    {
                        activeStreams[st.RootPid] = st;
                    }
                    else
                    {
                        disposedList.Add(st);
                    }
                }
            }

            foreach (var st in disposedList) st.Dispose();
        };

        // Initial discovery
        refreshStreams();

        var names = new List<string>();
        lock (streamsLock)
        {
            foreach (var kv in activeStreams) names.Add(kv.Value.Name + "(" + kv.Key + ")");
        }
        Console.Error.WriteLine("READY mode=" + (includePid > 0 ? "single-window" : "allowlist-no-discord") + " streams=[" + string.Join(",", names) + "]");

        if (testOnly)
        {
            Thread.Sleep(150);
            lock (streamsLock)
            {
                foreach (var kv in activeStreams) kv.Value.Dispose();
            }
            return 0;
        }

        // Background thread polls for new apps every 1.5s WITHOUT EVER blocking the real-time audio loop!
        Thread bgRefresh = new Thread(() =>
        {
            while (!stopping)
            {
                Thread.Sleep(1500);
                if (stopping) break;
                try { refreshStreams(); } catch { }
            }
        });
        bgRefresh.IsBackground = true;
        bgRefresh.SetApartmentState(ApartmentState.MTA);
        bgRefresh.Start();

        // Real-time 10ms stereo mixing loop (480 frames = 960 Int16 samples = 1920 bytes)
        const int FRAME_SAMPLES = 480 * 2;
        const int FRAME_BYTES = FRAME_SAMPLES * 2;
        int[] mixAccum = new int[FRAME_SAMPLES];
        byte[] outBytes = new byte[FRAME_BYTES];
        Stream stdout = Console.OpenStandardOutput();

        var sw = Stopwatch.StartNew();
        double tickMs = 10.0;
        double nextTickMs = tickMs;
        double freqToMs = 1000.0 / Stopwatch.Frequency;

        while (!stopping)
        {
            Array.Clear(mixAccum, 0, FRAME_SAMPLES);

            lock (streamsLock)
            {
                foreach (var kv in activeStreams)
                {
                    kv.Value.DrainFromWasapi();
                    kv.Value.MixInto(mixAccum, FRAME_SAMPLES);
                }
            }

            for (int i = 0; i < FRAME_SAMPLES; i++)
            {
                int v = mixAccum[i];
                if (v > 32767) v = 32767;
                else if (v < -32768) v = -32768;
                outBytes[i * 2] = (byte)(v & 0xFF);
                outBytes[i * 2 + 1] = (byte)((v >> 8) & 0xFF);
            }

            try
            {
                stdout.Write(outBytes, 0, FRAME_BYTES);
                stdout.Flush();
            }
            catch
            {
                break;
            }

            double nowMs = sw.ElapsedTicks * freqToMs;
            double waitMs = nextTickMs - nowMs;
            if (waitMs >= 2.0)
            {
                Thread.Sleep((int)(waitMs - 1.0));
            }
            while (sw.ElapsedTicks * freqToMs < nextTickMs)
            {
                Thread.SpinWait(50);
            }

            nextTickMs += tickMs;
            if ((sw.ElapsedTicks * freqToMs) - nextTickMs > 80.0)
            {
                nextTickMs = (sw.ElapsedTicks * freqToMs) + tickMs;
            }
        }

        stopping = true;
        lock (streamsLock)
        {
            foreach (var kv in activeStreams) kv.Value.Dispose();
        }
        return 0;
    }
}
