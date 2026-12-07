// Trinity.exe — the drop-in as one file: put it into a project folder and double-click.
//
// pack.js compiles this with the C# compiler every Windows has (.NET Framework 4, csc.exe) and appends the drop-in
// zip right behind the program: [this program][TRINZIP1][zip length, 8 bytes][zip]. The program finds its own end
// from its PE headers, so a code signature appended later (signtool, at the very end of the file) does not disturb
// it. On a double-click it
//   1. unpacks the zip into <folder>\trinity-dropin-<time>\ (.trinity\, runtime\node.exe, the launchers),
//   2. runs dropin.js with that Node — it moves the engine into trinity-workbench\, copies Node next to it and wires
//      the project (no question about an empty folder: the file was put here on purpose),
//   3. removes the unpacked folder and starts the workbench; the browser opens. Closing the window stops it.
// Nothing is installed: everything stays in the project folder (see engine/dropin.js).

using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Text;

static class TrinityExe
{
    // a window onto part of the file: the zip inside this program
    sealed class Part : Stream
    {
        readonly Stream s; readonly long start, length; long pos;
        public Part(Stream s, long start, long length) { this.s = s; this.start = start; this.length = length; }
        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return length; } }
        public override long Position { get { return pos; } set { pos = value; } }
        public override int Read(byte[] buf, int off, int count)
        {
            if (pos >= length) return 0;
            if (count > length - pos) count = (int)(length - pos);
            s.Position = start + pos;
            int n = s.Read(buf, off, count);
            pos += n;
            return n;
        }
        public override long Seek(long offset, SeekOrigin origin)
        {
            pos = origin == SeekOrigin.Begin ? offset : origin == SeekOrigin.Current ? pos + offset : length + offset;
            return pos;
        }
        public override void Flush() { }
        public override void SetLength(long v) { throw new NotSupportedException(); }
        public override void Write(byte[] b, int o, int c) { throw new NotSupportedException(); }
    }

    static int Fail(string msg)
    {
        Console.WriteLine();
        Console.WriteLine("  x " + msg);
        Console.WriteLine();
        Console.WriteLine("  Taste druecken / press a key ...");
        Console.ReadKey(true);
        return 1;
    }

    static void RemoveDir(string dir)
    {
        if (!Directory.Exists(dir)) return;
        foreach (var f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) File.SetAttributes(f, FileAttributes.Normal);
        Directory.Delete(dir, true);
    }

    // where the program itself ends: the furthest section in the file (PE headers); behind it lies the payload
    static long ProgramEnd(Stream fs)
    {
        var r = new BinaryReader(fs);
        fs.Position = 0x3C;
        int pe = r.ReadInt32();
        fs.Position = pe + 6;
        int sections = r.ReadUInt16();
        fs.Position = pe + 20;
        int optional = r.ReadUInt16();
        long end = 0, table = pe + 24 + optional;
        for (int i = 0; i < sections; i++)
        {
            fs.Position = table + i * 40 + 16;
            long size = r.ReadUInt32(), at = r.ReadUInt32();
            if (at + size > end) end = at + size;
        }
        return end;
    }

    static int Run(string exe, string args, string cwd)
    {
        var psi = new ProcessStartInfo(exe, args) { UseShellExecute = false, WorkingDirectory = cwd };
        using (var p = Process.Start(psi)) { p.WaitForExit(); return p.ExitCode; }
    }

    static int Main()
    {
        Console.OutputEncoding = Encoding.UTF8;
        Console.Title = "Trinity";
        string self = Process.GetCurrentProcess().MainModule.FileName;
        string dir = Path.GetDirectoryName(Path.GetFullPath(self));
        string tmp = Path.Combine(dir, "trinity-dropin-" + DateTime.Now.ToString("yyyyMMddHHmmss"));

        Console.WriteLine();
        Console.WriteLine("  Trinity");
        Console.WriteLine("  " + dir);
        Console.WriteLine();
        Console.WriteLine("  Packe aus / unpacking ...");
        try
        {
            using (var fs = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                long start = ProgramEnd(fs);
                var head = new byte[16];
                fs.Position = start;
                if (fs.Read(head, 0, 16) != 16 || Encoding.ASCII.GetString(head, 0, 8) != "TRINZIP1") return Fail("Diese Datei ist beschaedigt / this file is damaged.");
                long len = BitConverter.ToInt64(head, 8);
                if (len <= 0 || start + 16 + len > fs.Length) return Fail("Diese Datei ist beschaedigt / this file is damaged.");
                using (var zip = new ZipArchive(new Part(fs, start + 16, len), ZipArchiveMode.Read))
                {
                    string root = Path.GetFullPath(tmp) + Path.DirectorySeparatorChar;
                    foreach (var e in zip.Entries)
                    {
                        string target = Path.GetFullPath(Path.Combine(tmp, e.FullName.Replace('/', Path.DirectorySeparatorChar)));
                        if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) continue;
                        if (e.FullName.EndsWith("/")) { Directory.CreateDirectory(target); continue; }
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        using (var src = e.Open())
                        using (var dst = File.Create(target)) src.CopyTo(dst);
                    }
                }
            }
        }
        catch (Exception ex) { return Fail(ex.Message); }

        string node = Path.Combine(tmp, "runtime", "node.exe");
        string dropin = Path.Combine(tmp, ".trinity", "trinity-app", "engine", "dropin.js");
        int code = Run(node, "\"" + dropin + "\" \"" + tmp + "\" --yes --no-ui", dir);
        try { RemoveDir(tmp); } catch { /* left for the next run */ }
        if (code != 0) return Fail("Einrichten hat nicht geklappt, siehe oben / setup failed, see above.");

        string wb = Path.Combine(dir, "trinity-workbench");
        string baseDir = File.Exists(Path.Combine(wb, "trinity.js")) ? wb : dir;
        string own = Path.Combine(baseDir, "runtime", "node.exe");
        Console.WriteLine();
        Console.WriteLine("  Trinity laeuft. Dieses Fenster offen lassen; schliessen beendet Trinity.");
        Console.WriteLine("  Trinity is running. Keep this window open; closing it stops Trinity.");
        Console.WriteLine();
        return Run(File.Exists(own) ? own : "node", "\"" + Path.Combine(baseDir, "trinity.js") + "\" ui", baseDir);
    }
}
