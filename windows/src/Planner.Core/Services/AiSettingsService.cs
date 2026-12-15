using Planner.Core.Localization;
using System.Security.Cryptography;
using Planner.Core.Ports;

namespace Planner.Core.Services;

public sealed record AiSaveResult(bool Ok, string Message);

/// <summary>验证草稿并分别保存普通设置和绑定目标的凭证，不把密钥放入状态历史。</summary>
public sealed class AiSettingsService(StateSession session, ISecretStore secrets)
{
    public AiSaveResult Save(string address, string model, string newKey)
    {
        var url = address.Trim();
        var name = model.Trim();
        var key = newKey.Trim();
        var validAddress = AiEndpoint.TryResolve(url, out var endpoint);
        if (url.Length != 0 && !validAddress)
            return new(false, Ui.T("请填写有效的 HTTPS 地址，不带账号、查询参数或片段。"));
        if (newKey.Any(char.IsControl) || key.Length > 4096)
            return new(false, Ui.T("密钥不能包含换行或控制字符，长度最多 4096。"));
        if (key.Length > 0 && url.Length == 0)
            return new(false, Ui.T("请先填写这份密钥对应的服务地址。"));
        if (key.Length == 0 && secrets.HasSecret && (endpoint is null || !secrets.CanUse(endpoint)))
            return new(false, Ui.T("当前地址不能沿用原密钥。请输入新密钥，或先清除原密钥。"));

        var saved = session.State.Settings;
        if (saved.ApiBaseUrl != url || saved.Model != name)
        {
            var result = session.Commit(state =>
            {
                state.Settings.ApiBaseUrl = url;
                state.Settings.Model = name;
            });
            if (!result.Ok) return new(false, Ui.T("配置未保存。请检查输入，或刷新后再试。"));
        }
        if (key.Length > 0)
        {
            try { secrets.Write(endpoint!, key); }
            catch (Exception ex) when (ex is CryptographicException or IOException or UnauthorizedAccessException or ArgumentException)
            {
                return new(false, Ui.T("地址和模型已保存，但新密钥未写入。请检查权限后重试。"));
            }
        }
        return new(true, Ui.T("配置已保存。"));
    }

    public AiSaveResult Clear()
    {
        try
        {
            secrets.Clear();
            return secrets.HasSecret ? new(false, Ui.T("密钥未清除。")) : new(true, Ui.T("本机密钥已清除。"));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return new(false, Ui.T("密钥未清除。请检查文件权限后重试。"));
        }
    }
}
