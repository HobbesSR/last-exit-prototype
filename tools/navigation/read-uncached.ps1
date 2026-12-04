param([Parameter(Mandatory = $true, Position = 0)][string] $CacheFile)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.Win32.SafeHandles;

public static class UncachedFileReader
{
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateFile(string name, uint access, uint share,
        IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool ReadFile(SafeFileHandle file, IntPtr buffer, uint count,
        out uint read, IntPtr overlapped);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileSizeEx(SafeFileHandle file, out long size);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool GetDiskFreeSpace(string root, out uint sectorsPerCluster,
        out uint bytesPerSector, out uint freeClusters, out uint totalClusters);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr VirtualAlloc(IntPtr address, UIntPtr size, uint allocation, uint protection);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool VirtualFree(IntPtr address, UIntPtr size, uint freeType);

    public sealed class Result
    {
        public double wall { get; set; }
        public long bytes { get; set; }
        public string sha256 { get; set; }
    }

    public static Result Read(string path)
    {
        string fullPath = Path.GetFullPath(path);
        uint sectorsPerCluster, sectorSize, freeClusters, totalClusters;
        if (!GetDiskFreeSpace(Path.GetPathRoot(fullPath), out sectorsPerCluster,
            out sectorSize, out freeClusters, out totalClusters))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "GetDiskFreeSpace failed");
        if (sectorSize == 0 || sectorSize > 1048576)
            throw new InvalidOperationException("Unsupported sector size: " + sectorSize);

        int chunkSize = (int)(1048576 / sectorSize * sectorSize);
        IntPtr allocation = VirtualAlloc(IntPtr.Zero, (UIntPtr)(ulong)(chunkSize + (long)sectorSize), 0x3000, 0x04);
        if (allocation == IntPtr.Zero)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "VirtualAlloc failed");

        try
        {
            long address = allocation.ToInt64();
            IntPtr buffer = new IntPtr(address + ((sectorSize - address % sectorSize) % sectorSize));
            byte[] data;
            Stopwatch timer = Stopwatch.StartNew();
            using (SafeFileHandle file = CreateFile(fullPath, 0x80000000, 7, IntPtr.Zero,
                3, 0x20000000, IntPtr.Zero))
            {
                if (file.IsInvalid)
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateFile failed");
                long fileSize;
                if (!GetFileSizeEx(file, out fileSize))
                    throw new Win32Exception(Marshal.GetLastWin32Error(), "GetFileSizeEx failed");
                if (fileSize < 0 || fileSize > Int32.MaxValue)
                    throw new InvalidOperationException("File size exceeds supported in-memory buffer");
                data = new byte[(int)fileSize];
                int offset = 0;
                while (offset < data.Length)
                {
                    int remaining = data.Length - offset;
                    uint requested = (uint)Math.Min(chunkSize,
                        ((long)remaining + sectorSize - 1) / sectorSize * sectorSize);
                    uint actual;
                    if (!ReadFile(file, buffer, requested, out actual, IntPtr.Zero))
                        throw new Win32Exception(Marshal.GetLastWin32Error(), "ReadFile failed");
                    if (actual == 0 || actual > remaining)
                        throw new IOException("File size changed or read ended unexpectedly");
                    Marshal.Copy(buffer, data, offset, (int)actual);
                    offset += (int)actual;
                    if (offset < data.Length && actual % sectorSize != 0)
                        throw new IOException("Unaligned short read before end of file");
                }
            }
            timer.Stop();
            using (SHA256 hash = SHA256.Create())
            {
                return new Result { wall = timer.Elapsed.TotalMilliseconds, bytes = data.LongLength,
                    sha256 = BitConverter.ToString(hash.ComputeHash(data)).Replace("-", "").ToLowerInvariant() };
            }
        }
        finally
        {
            VirtualFree(allocation, UIntPtr.Zero, 0x8000);
        }
    }
}
'@

try {
    [UncachedFileReader]::Read($CacheFile) | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine($_.Exception.ToString())
    exit 1
}
