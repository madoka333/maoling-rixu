using System.Security.Cryptography;
using System.Text;
using Planner.Core.Ports;

namespace Planner.Infrastructure.Security;

/// <summary>API Key 的本机加密存储：Windows DPAPI（CurrentUser）+ 独立文件。
/// 只在这台机器、这个用户下可解密；不进入状态文件、备份、日志或任何导出物。</summary>
[System.Runtime.Versioning.SupportedOSPlatform("windows")]
public sealed class DpapiSecretStore : ISecretStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("maolingrixu.ai.key.v1");
    private readonly string _path;

    public DpapiSecretStore(string path)
    {
        _path = path;
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(path)!);
    }

    public string FilePath => _path;

    public bool HasSecret => File.Exists(_path) && new FileInfo(_path).Length > 0;

    public string? Read()
    {
        try
        {
            if (!HasSecret) return null;
            var protectedBytes = File.ReadAllBytes(_path);
            var plain = ProtectedData.Unprotect(protectedBytes, Entropy, DataProtectionScope.CurrentUser);
            var value = Encoding.UTF8.GetString(plain);
            return value.Length == 0 ? null : value;
        }
        catch (CryptographicException) { return null; }
        catch (IOException) { return null; }
    }

    public void Write(string? secret)
    {
        if (string.IsNullOrEmpty(secret)) { Clear(); return; }
        var protectedBytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(secret), Entropy, DataProtectionScope.CurrentUser);
        var tmp = _path + ".tmp";
        File.WriteAllBytes(tmp, protectedBytes);
        File.Move(tmp, _path, overwrite: true);
    }

    public void Clear()
    {
        try { if (File.Exists(_path)) File.Delete(_path); } catch (IOException) { }
    }
}
