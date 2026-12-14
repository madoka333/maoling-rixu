using System.Windows;
using Planner.Core.Models;
using System.Windows.Input;
using System.Windows.Controls;
using Planner.Windows.Common;

namespace Planner.Windows.Views;

public partial class MemoEditorWindow : Window
{
    private readonly Func<string, bool, SaveResult> _save;

    public MemoEditorWindow(Memo? existing, Func<string, bool, SaveResult> save)
    {
        InitializeComponent();
        _save = save;
        if (existing is null) return;
        Heading.Text = "编辑备忘";
        BodyBox.Text = existing.Body;
        BodyBox.CaretIndex = BodyBox.Text.Length;
        PinnedBox.IsChecked = existing.Pinned;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        var body = BodyBox.Text.Trim();
        if (body.Length == 0) { Fail("备忘不能为空"); return; }
        if (body.Length > StateValidator.MaxMemoLength) { Fail("备忘不能超过 " + StateValidator.MaxMemoLength + " 字"); return; }
        var result = _save(body, PinnedBox.IsChecked == true);
        if (!result.Ok) { Fail(SaveFeedback.Describe(result)); return; }
        DialogResult = true;
    }

    private void HandleSaveShortcut(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter || Keyboard.Modifiers != ModifierKeys.Control) return;
        e.Handled = true;
        Save_Click(sender, e);
    }

    private void BodyChanged(object sender, TextChangedEventArgs e)
    {
        if (ErrorText?.Text == "备忘不能为空" && !string.IsNullOrWhiteSpace(BodyBox.Text))
            ErrorText.Visibility = Visibility.Collapsed;
    }

    private void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
