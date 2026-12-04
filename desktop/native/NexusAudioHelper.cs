/**
 * NexusAudioHelper — Ultra-lightweight Windows 10/11 WASAPI Process Loopback Audio Capture.
 *
 * Captures 48kHz Stereo 16-bit PCM directly to stdout while EXCLUDING Discord's
 * process tree (or INCLUDING only a specific game/window process tree!).
 *
 * Zero external dependencies — compiles with built-in .NET Framework 4.x (csc.exe)
 * and runs natively on Windows 10 (2004+/22H2) and Windows 11 with <0.5% CPU usage.
 *
 * Usage:
 *   NexusAudioHelper.exe --exclude-names Discord,DiscordPTB,DiscordCanary,Vesktop --fallback-exclude-pid 1234
 *   NexusAudioHelper.exe --include-pid 5678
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
    static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");

    const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
    const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
    const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
    const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
    const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;

    const int PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0;
    const int PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE = 1;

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

    [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = false)]
    static extern void ActivateAudioInterfaceAsync(
        [MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
        [In] ref Guid riid,
        [In] ref PROPVARIANT activationParams,
        IActivateAudioInterfaceCompletionHandler completionHandler,
        out IActivateAudioInterfaceAsyncOperation activationOperation
    );

    // Win32 toolhelp snapshot to find true root parent PID of Discord.exe (no slow WMI!)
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

    static uint FindRootPidByNames(List<string> targetNames)
    {
        var nameSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var n in targetNames)
        {
            string clean = n.Trim();
            if (clean.Length == 0) continue;
            if (!clean.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) clean += ".exe";
            nameSet.Add(clean);
        }
        if (nameSet.Count == 0) return 0;

        IntPtr snap = CreateToolhelp32Snapshot(0x00000002, 0); // TH32CS_SNAPPROCESS
        if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return 0;

        var matching = new Dictionary<uint, uint>(); // pid -> parentPid
        try
        {
            var entry = new PROCESSENTRY32();
            entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
            if (Process32First(snap, ref entry))
            {
                do
                {
                    if (nameSet.Contains(entry.szExeFile))
                    {
                        matching[entry.th32ProcessID] = entry.th32ParentProcessID;
                    }
                } while (Process32Next(snap, ref entry));
            }
        }
        finally
        {
            CloseHandle(snap);
        }

        if (matching.Count == 0) return 0;

        // Return the root-most process (whose parent is NOT in the matching set) so EXCLUDE_TARGET_PROCESS_TREE covers all children!
        foreach (var kv in matching)
        {
            if (!matching.ContainsKey(kv.Value))
            {
                return kv.Key;
            }
        }
        foreach (var kv in matching) return kv.Key;
        return 0;
    }

    static IAudioClient ActivateProcessLoopback(uint targetPid, int mode)
    {
        var p = new AUDIOCLIENT_ACTIVATION_PARAMS
        {
            ActivationType = 1,
            ProcessLoopbackParams = new AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
            {
                TargetProcessId = targetPid,
                ProcessLoopbackMode = mode
            }
        };

        IntPtr ptr = Marshal.AllocHGlobal(Marshal.SizeOf(p));
        try
        {
            Marshal.StructureToPtr(p, ptr, false);
            var pv = new PROPVARIANT
            {
                vt = 65, // VT_BLOB
                blob = new BLOB { cbSize = (uint)Marshal.SizeOf(p), pBlobData = ptr }
            };

            var handler = new ActivationHandler();
            Guid iid = IID_IAudioClient;
            IActivateAudioInterfaceAsyncOperation op;
            ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, ref iid, ref pv, handler, out op);
            if (!handler.Done.WaitOne(4000) || handler.Hr != 0 || handler.Client == null)
            {
                throw new Exception("ActivateAudioInterfaceAsync failed: HR=0x" + handler.Hr.ToString("X8"));
            }
            return handler.Client;
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
    }

    [MTAThread]
    static int Main(string[] args)
    {
        var excludeNames = new List<string>();
        uint includePid = 0;
        uint fallbackExcludePid = (uint)Process.GetCurrentProcess().Id;
        bool testOnly = false;

        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--exclude-names" && i + 1 < args.Length)
            {
                excludeNames.AddRange(args[++i].Split(','));
            }
            else if (args[i] == "--include-pid" && i + 1 < args.Length)
            {
                uint.TryParse(args[++i], out includePid);
            }
            else if (args[i] == "--fallback-exclude-pid" && i + 1 < args.Length)
            {
                uint.TryParse(args[++i], out fallbackExcludePid);
            }
            else if (args[i] == "--test")
            {
                testOnly = true;
            }
        }

        uint activePid = 0;
        int mode = PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE;

        if (includePid > 0)
        {
            activePid = includePid;
            mode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
        }
        else
        {
            uint found = FindRootPidByNames(excludeNames);
            activePid = found > 0 ? found : fallbackExcludePid;
            mode = PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE;
        }

        try
        {
            var client = ActivateProcessLoopback(activePid, mode);

            // 48kHz, Stereo (2ch), 16-bit signed PCM -> super light IPC & crisp stereo quality
            var wfx = new WAVEFORMATEX
            {
                wFormatTag = 1, // WAVE_FORMAT_PCM
                nChannels = 2,
                nSamplesPerSec = 48000,
                wBitsPerSample = 16,
                nBlockAlign = 4,
                nAvgBytesPerSec = 48000 * 4,
                cbSize = 0
            };

            uint flags = AUDCLNT_STREAMFLAGS_LOOPBACK
                       | AUDCLNT_STREAMFLAGS_EVENTCALLBACK
                       | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                       | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;

            int hr = client.Initialize(0 /* SHARED */, flags, 200000 /* 20ms */, 0, ref wfx, IntPtr.Zero);
            if (hr != 0)
            {
                Console.Error.WriteLine("INIT_ERR: 0x" + hr.ToString("X8"));
                return 2;
            }

            var readyEvent = new AutoResetEvent(false);
            client.SetEventHandle(readyEvent.SafeWaitHandle.DangerousGetHandle());

            object capObj;
            Guid capIid = IID_IAudioCaptureClient;
            hr = client.GetService(ref capIid, out capObj);
            if (hr != 0 || capObj == null)
            {
                Console.Error.WriteLine("CAPTURE_SVC_ERR: 0x" + hr.ToString("X8"));
                return 3;
            }
            var capture = (IAudioCaptureClient)capObj;

            hr = client.Start();
            if (hr != 0)
            {
                Console.Error.WriteLine("START_ERR: 0x" + hr.ToString("X8"));
                return 4;
            }

            Console.Error.WriteLine("READY pid=" + activePid + " mode=" + (mode == 0 ? "include" : "exclude"));

            if (testOnly)
            {
                Thread.Sleep(200);
                client.Stop();
                return 0;
            }

            Stream stdout = Console.OpenStandardOutput();
            byte[] transferBuf = new byte[48000 * 4]; // reusable buffer -> ZERO GC!
            byte[] silenceBuf = new byte[960 * 4];    // 20ms stereo silence

            while (true)
            {
                readyEvent.WaitOne(25);
                uint packetFrames;
                while (capture.GetNextPacketSize(out packetFrames) == 0 && packetFrames > 0)
                {
                    IntPtr dataPtr;
                    uint framesRead;
                    uint bufFlags;
                    ulong devPos, qpcPos;
                    if (capture.GetBuffer(out dataPtr, out framesRead, out bufFlags, out devPos, out qpcPos) != 0)
                    {
                        break;
                    }

                    int byteCount = (int)(framesRead * 4);
                    try
                    {
                        if ((bufFlags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || dataPtr == IntPtr.Zero)
                        {
                            int remaining = byteCount;
                            while (remaining > 0)
                            {
                                int chunk = Math.Min(remaining, silenceBuf.Length);
                                stdout.Write(silenceBuf, 0, chunk);
                                remaining -= chunk;
                            }
                        }
                        else
                        {
                            if (byteCount > transferBuf.Length) transferBuf = new byte[byteCount];
                            Marshal.Copy(dataPtr, transferBuf, 0, byteCount);
                            stdout.Write(transferBuf, 0, byteCount);
                        }
                        stdout.Flush();
                    }
                    catch
                    {
                        client.Stop();
                        return 0;
                    }
                    finally
                    {
                        capture.ReleaseBuffer(framesRead);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("FATAL: " + ex.Message);
            return 1;
        }
    }
}
