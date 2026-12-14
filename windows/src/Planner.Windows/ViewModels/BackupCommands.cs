using System.IO;
using System.Windows;
using System.Windows.Input;
using Microsoft.Win32;
using Planner.Core.Models;
using Planner.Infrastructure.Persistence;

namespace Planner.Windows.ViewModels;

public sealed partial class MainViewModel
{
    public ICommand ExportBackupCommand { get; }
    public ICommand ImportBackupCommand { get; }
    public string BackupSummary => WindowsBackup.Describe(_session.State);

    private void ExportBackup()
    {
        var dialog = new SaveFileDialog
        {
            Title = "导出 Windows 备份 · 请选择新文件名",
            Filter = "Windows 备份 (*.json)|*.json", DefaultExt = ".json",
            FileName = $"MaolingRixu-windows-{DateTime.Now:yyyy-MM-dd-HHmmss}.json",
            AddExtension = true, OverwritePrompt = false
        };
        if (dialog.ShowDialog() != true) return;
        try
        {
            WindowsBackup.WriteNew(_session, dialog.FileName);
            MessageBox.Show("备份已保存。文件含私人记录，请妥善保管。", "猫铃日序");
        }
        catch (InvalidDataException error) { ReportBackupError(error.Message); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            ReportBackupError(File.Exists(dialog.FileName)
                ? "文件已存在。为保留原备份，请换一个文件名。"
                : "无法保存，请检查文件夹权限和可用空间。");
        }
    }

    private void ImportBackup()
    {
        var dialog = new OpenFileDialog
        {
            Title = "选择 Windows 备份或完整的旧版状态文件",
            Filter = "Windows 备份 (*.json)|*.json", CheckFileExists = true, Multiselect = false
        };
        if (dialog.ShowDialog() != true) return;
        try
        {
            var preview = WindowsBackup.Preview(_session, dialog.FileName);
            var message = $"本机\n{BackupSummary}\n\n备份\n{preview.Summary}\n\n"
                + "计划、备忘、学期、作息、课程和建议历史将整批替换。\n"
                + "保留本机 AI 服务、密钥、主题和课表开关。\n\n确认导入这份备份吗？";
            if (MessageBox.Show(message, "核对 Windows 备份", MessageBoxButton.YesNo,
                    MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            var result = preview.Apply(out var undo);
            if (!result.Ok) { ShowError(result); return; }
            RefreshImportedContent();
            SetUndo("已导入 Windows 备份。下次修改前可以撤回。", () => UndoImport(undo!));
        }
        catch (InvalidDataException error) { ReportBackupError(error.Message); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            ReportBackupError("无法打开所选文件。请检查读取权限后重试。");
        }
    }

    private void UndoImport(WindowsBackup undo)
    {
        var result = undo.Apply(out _);
        if (result.Ok)
        {
            RefreshImportedContent();
            DismissNotice();
            UndoLabel = "已还原导入前的数据";
            _noticeVersion = _session.Version;
            return;
        }
        ShowError(result);
        if (result.Status == SaveStatus.PersistFailed)
            SetUndo("撤回没有保存，可重试。", () => UndoImport(undo));
    }

    private void RefreshImportedContent()
    {
        _applyUndoToken = null;
        AiStatus = string.Empty;
        _termStartDraft = _session.State.Term?.StartDate ?? string.Empty;
        _termWeeksDraft = _session.State.Term?.TotalWeeks.ToString() ?? string.Empty;
        MemoSearch = string.Empty;
        NotifySettings();
        Refresh();
    }

    private static void ReportBackupError(string message) =>
        MessageBox.Show(message, "猫铃日序 · 备份", MessageBoxButton.OK, MessageBoxImage.Warning);
}
