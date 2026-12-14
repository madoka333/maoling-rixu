using System.Windows;
using Planner.Core.Models;

namespace Planner.Windows.Views;

public partial class MemoEditorWindow : Window
{
    public string Body { get; private set; } = string.Empty;
    public bool Pinned { get; private set; }

    public MemoEditorWindow(Memo? existing)
    {
        InitializeComponent();
        if (existing is null) return;
        BodyBox.Text = existing.Body;
        PinnedBox.IsChecked = existing.Pinned;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        var body = BodyBox.Text.Trim();
        if (body.Length == 0) { Fail("备忘不能为空"); return; }
        if (body.Length > StateValidator.MaxMemoLength) { Fail("备忘不能超过 " + StateValidator.MaxMemoLength + " 字"); return; }
        Body = body;
        Pinned = PinnedBox.IsChecked == true;
        DialogResult = true;
    }

    private void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
