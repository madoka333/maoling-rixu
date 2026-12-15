using Planner.Core.Localization;
using System.Text;
using Planner.Core.Services;

namespace Planner.Infrastructure.Persistence;

public static class CourseCsvFile
{
    public static string Read(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length > CourseCsvPreview.MaxBytes)
            throw new InvalidDataException(Ui.T("文件超过 2 MB，请分成多个 CSV 后重试。"));
        var bytes = new byte[checked((int)stream.Length)];
        stream.ReadExactly(bytes);
        var offset = bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble) ? Encoding.UTF8.Preamble.Length : 0;
        try
        {
            var text = new UTF8Encoding(false, true).GetString(bytes, offset, bytes.Length - offset);
            if (text.Contains('\0')) throw new InvalidDataException(Ui.T("请选择 UTF-8 编码的课表 CSV。"));
            return text;
        }
        catch (DecoderFallbackException)
        {
            throw new InvalidDataException(Ui.T("无法读取文字。请将课表另存为 UTF-8 编码的 CSV。"));
        }
    }
}
