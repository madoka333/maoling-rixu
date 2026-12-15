using Planner.Core.Localization;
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
        Language = System.Windows.Markup.XmlLanguage.GetLanguage(Ui.Language);
        var canAdd = preview.CanApply;
        Heading.Text = canAdd ? Ui.F("将新增 {0} 门课程", preview.Rows.Count) : Ui.T("没有可导入的课程");
        var missingTime = preview.Rows.Count(r => r.Draft.TimeMode == "unscheduled");
        var counts = new List<string>();
        if (preview.Skipped > 0) counts.Add(Ui.F("跳过 {0} 行", preview.Skipped) + (preview.Duplicates > 0 ? Ui.F("（含 {0} 行重复）", preview.Duplicates) : ""));
        if (missingTime > 0) counts.Add(Ui.F("新增中 {0} 门时间待定", missingTime));
        Summary.Text = !canAdd ? DescribeError(preview.Error)
            : Ui.T("保留原课表，确认后一次写入。下次修改前可撤回。") +
              (counts.Count > 0 ? "\n" + string.Join(" · ", counts) : "");
        WarningPanel.Visibility = preview.Warnings.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
        WarningList.Header = Ui.F("请核对 {0} 条提示", preview.Warnings.Count);
        WarningText.Text = string.Join(Environment.NewLine, preview.Warnings);
        ImportButton.Visibility = canAdd ? Visibility.Visible : Visibility.Collapsed;
        ImportButton.IsEnabled = canAdd;
        ImportButton.Content = Ui.F("导入 {0} 门", preview.Rows.Count);
        HelpPanel.Visibility = canAdd ? Visibility.Collapsed : Visibility.Visible;
        CancelButton.Content = canAdd ? Ui.T("取消") : Ui.T("关闭");
        PreviewRows.ItemsSource = preview.Rows.Select(Describe).ToArray();
    }

    private static string DescribeError(string? code) => code switch
    {
        "csv.empty" => Ui.T("文件为空，请先添加表头和课程。"),
        "csv.header" => Ui.T("请检查课程和星期两列表头，至少填写一行课程。"),
        "csv.duplicateHeader" => Ui.T("同一字段有多列表头，请只保留一列再试。"),
        "csv.capacity" => Ui.T("导入后将超过 200 门课的上限。请减少行数再试，尚未写入。"),
        "csv.tooLarge" or "csv.tooManyRows" => Ui.T("每次最多读取 2 MB 和 5000 行数据。请拆分文件后重试。"),
        "csv.structure" => Ui.T("文件结构有误。为避免错列，整份文件都未导入。"),
        "csv.encoding" => Ui.T("请选择 UTF-8 编码的 CSV 文件。"),
        "courses.needTerm" => Ui.T("请先在设置中保存学期。"),
        _ => Ui.T("请查看下方提示，检查重复或格式有误的行。原课表未改动。")
    };

    private static Row Describe(CourseCsvRow row)
    {
        var d = row.Draft;
        var day = Ui.Weekday(d.Weekday!.Value);
        var time = d.TimeMode switch
        {
            "fixed" => Ui.F("{0} 开始 · {1} 分钟", d.Start, d.DurationMin),
            "periods" => d.StartPeriod == d.EndPeriod ? Ui.F("第 {0} 节", d.StartPeriod) : Ui.F("第 {0}–{1} 节", d.StartPeriod, d.EndPeriod),
            _ => Ui.T("时间待定")
        };
        var details = string.Join(" · ", new[] { d.Location, d.Note }.Where(s => s.Length > 0));
        return new Row(Ui.F("第 {0} 行", row.Line), d.Title, $"{day} · {time} · {CourseService.WeekLabel(d.Weeks!)}", details);
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Import_Click(object sender, RoutedEventArgs e)
    {
        if (ImportButton.IsEnabled) DialogResult = true;
    }
}
