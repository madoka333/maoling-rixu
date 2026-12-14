using System.Windows;
using Planner.Core.Services;

namespace Planner.Windows.Views;

public partial class CourseCsvPreviewWindow : Window
{
    private sealed record Row(string Line, string Title, string When, string Detail)
    {
        public Visibility DetailVisibility => Detail.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    public CourseCsvPreviewWindow(CourseCsvPreview preview)
    {
        InitializeComponent();
        var canAdd = preview.CanApply;
        Heading.Text = canAdd ? $"将新增 {preview.Rows.Count} 门课程" : "没有可导入的课程";
        var missingTime = preview.Rows.Count(r => r.Draft.TimeMode == "unscheduled");
        var counts = new List<string>();
        if (preview.Skipped > 0) counts.Add($"跳过 {preview.Skipped} 行" + (preview.Duplicates > 0 ? $"（含 {preview.Duplicates} 行重复）" : ""));
        if (missingTime > 0) counts.Add($"新增中 {missingTime} 门时间待定");
        Summary.Text = !canAdd ? DescribeError(preview.Error)
            : "保留原课表，确认后一次写入。下次修改前可撤回。" +
              (counts.Count > 0 ? "\n" + string.Join(" · ", counts) : "");
        WarningPanel.Visibility = preview.Warnings.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
        WarningList.Header = $"请核对 {preview.Warnings.Count} 条提示";
        WarningText.Text = string.Join(Environment.NewLine, preview.Warnings);
        ImportButton.Visibility = canAdd ? Visibility.Visible : Visibility.Collapsed;
        ImportButton.IsEnabled = canAdd;
        ImportButton.Content = $"导入 {preview.Rows.Count} 门";
        HelpPanel.Visibility = canAdd ? Visibility.Collapsed : Visibility.Visible;
        CancelButton.Content = canAdd ? "取消" : "关闭";
        PreviewRows.ItemsSource = preview.Rows.Select(Describe).ToArray();
    }

    private static string DescribeError(string? code) => code switch
    {
        "csv.empty" => "文件为空，请先添加表头和课程。",
        "csv.header" => "请检查课程和星期两列表头，至少填写一行课程。",
        "csv.duplicateHeader" => "同一字段有多列表头，请只保留一列再试。",
        "csv.capacity" => "导入后将超过 200 门课的上限。请减少行数再试，尚未写入。",
        "csv.tooLarge" or "csv.tooManyRows" => "每次最多读取 2 MB 和 5000 行数据。请拆分文件后重试。",
        "csv.structure" => "文件结构有误。为避免错列，整份文件都未导入。",
        "csv.encoding" => "请选择 UTF-8 编码的 CSV 文件。",
        "courses.needTerm" => "请先在设置中保存学期。",
        _ => "请查看下方提示，检查重复或格式有误的行。原课表未改动。"
    };

    private static Row Describe(CourseCsvRow row)
    {
        var d = row.Draft;
        var day = "周" + "一二三四五六日"[d.Weekday!.Value - 1];
        var time = d.TimeMode switch
        {
            "fixed" => $"{d.Start} 开始 · {d.DurationMin} 分钟",
            "periods" => d.StartPeriod == d.EndPeriod ? $"第 {d.StartPeriod} 节" : $"第 {d.StartPeriod}–{d.EndPeriod} 节",
            _ => "时间待定"
        };
        var details = string.Join(" · ", new[] { d.Location, d.Note }.Where(s => s.Length > 0));
        return new Row($"第 {row.Line} 行", d.Title, $"{day} · {time} · {CourseService.WeekLabel(d.Weeks!)}", details);
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Import_Click(object sender, RoutedEventArgs e)
    {
        if (ImportButton.IsEnabled) DialogResult = true;
    }
}
