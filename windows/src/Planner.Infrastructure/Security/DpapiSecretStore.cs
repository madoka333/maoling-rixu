using Planner.Core.Localization;
using System.Security.Cryptography;
using System.Text;
using Planner.Core.Ports;

namespace Planner.Infrastructure.Security;

/// <summary>DPAPI 按当前 Windows 用户和完整请求地址保护凭证。旧版无绑定的凭证必须重新输入。</summary>
[System.Runtime.Versioning.SupportedOSPlatform("windows")]
public sealed class DpapiSecretStore : ISecretStore
{
    private readonly string _path;
    private const int MaxFileBytes = 32 * 1024;

    public DpapiSecretStore(string path)
    {
        _path = Path.GetFullPath(path);
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
    }

    public bool HasSecret => File.Exists(_path);

    private static byte[] Entropy(Uri endpoint) =>
        SHA256.HashData(Encoding.UTF8.GetBytes("maolingrixu.ai.key.v2\n" + endpoint.AbsoluteUri));

    private byte[]? Open(Uri endpoint)
    {
        if (!HasSecret) return null;
        try
        {
            using var file = new FileStream(_path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
            if (file.Length is <= 0 or > MaxFileBytes) return null;
            var bytes = new byte[(int)file.Length];
            file.ReadExactly(bytes);
            return ProtectedData.Unprotect(bytes, Entropy(endpoint), DataProtectionScope.CurrentUser);
        }
        catch (Exception error) when (error is CryptographicException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public bool CanUse(Uri endpoint)
    {
        var plain = Open(endpoint);
        if (plain is null) return false;
        try { return plain.Length > 0; }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }

    public string? Read(Uri endpoint)
    {
        var plain = Open(endpoint);
        if (plain is null) return null;
        try { return plain.Length == 0 ? null : Encoding.UTF8.GetString(plain); }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }

    public void Write(Uri endpoint, string secret)
    {
        if (string.IsNullOrWhiteSpace(secret) || secret.Length > 4096 || secret.Any(char.IsControl))
            throw new ArgumentException(Ui.T("密钥格式不正确。"), nameof(secret));
        var plain = Encoding.UTF8.GetBytes(secret);
        byte[] bytes;
        try { bytes = ProtectedData.Protect(plain, Entropy(endpoint), DataProtectionScope.CurrentUser); }
        finally { CryptographicOperations.ZeroMemory(plain); }
        var tmp = _path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(bytes);
                file.Flush(true);
            }
            File.Move(tmp, _path, overwrite: true);
        }
        finally
        {
            if (File.Exists(tmp)) File.Delete(tmp);
        }
    }

    public void Clear() => File.Delete(_path);
}
